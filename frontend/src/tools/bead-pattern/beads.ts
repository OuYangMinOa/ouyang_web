import { newCanvas } from '../kit/canvas'

export type Bead = { code: string; name: string; hex: string }

// 市面上常見的豆子顏色，編號是自己排的，買的時候挑最接近的就好
export const BEADS: Bead[] = [
  ['A1', '白', '#fbfbf8'], ['A2', '米白', '#f3ead3'], ['A3', '淺灰', '#c9ccd0'], ['A4', '灰', '#91959b'], ['A5', '深灰', '#54585e'], ['A6', '黑', '#1c1d20'],
  ['B1', '淺黃', '#fff3a0'], ['B2', '黃', '#ffd92f'], ['B3', '芥末黃', '#e0a81c'], ['B4', '杏', '#ffcf9e'], ['B5', '橘', '#ff8d2a'], ['B6', '深橘', '#e8601a'],
  ['C1', '淺粉', '#ffd6dc'], ['C2', '粉紅', '#ff9db5'], ['C3', '桃紅', '#ef4f8b'], ['C4', '珊瑚', '#ff7766'], ['C5', '紅', '#d92b2f'], ['C6', '酒紅', '#8a1d33'],
  ['D1', '淺紫', '#d9c7f0'], ['D2', '薰衣草', '#ab8fdc'], ['D3', '紫', '#7448b0'], ['D4', '深紫', '#452a72'],
  ['E1', '淺藍', '#c5e6f8'], ['E2', '天藍', '#74c0ee'], ['E3', '藍', '#2b7fd0'], ['E4', '寶藍', '#1c4fa3'], ['E5', '深藍', '#1b2b57'], ['E6', '藍灰', '#6f8ba4'],
  ['F1', '薄荷', '#bdeadb'], ['F2', '湖水綠', '#4cc0b5'], ['F3', '藍綠', '#11808a'], ['F4', '淺綠', '#c0e58a'], ['F5', '草綠', '#6fb93e'], ['F6', '綠', '#2c8f45'], ['F7', '墨綠', '#1f5237'], ['F8', '橄欖', '#7c7f38'],
  ['G1', '膚', '#f7d3b8'], ['G2', '淺棕', '#d5a171'], ['G3', '焦糖', '#b06f37'], ['G4', '棕', '#7d4a27'], ['G5', '咖啡', '#4b2d1d'], ['G6', '玫瑰棕', '#a86b62'],
].map(([code, name, hex]) => ({ code, name, hex }))

type Lab = [number, number, number]
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

/** OKLab：數字的距離接近眼睛覺得的差距 */
function oklab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [linear(r / 255), linear(g / 255), linear(b / 255)]
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const RGB = BEADS.map((b) => [1, 3, 5].map((i) => parseInt(b.hex.slice(i, i + 2), 16)))
const LAB = RGB.map(([r, g, b]) => oklab(r, g, b))

function nearest(lab: Lab, allowed: number[]): number {
  let best = allowed[0]
  let top = Infinity
  for (const i of allowed) {
    const p = LAB[i]
    // 顏色差比明暗差更明顯，加重一點
    const d = (p[0] - lab[0]) ** 2 + ((p[1] - lab[1]) ** 2 + (p[2] - lab[2]) ** 2) * 1.6
    if (d < top) {
      top = d
      best = i
    }
  }
  return best
}

export type Pattern = { cols: number; rows: number; /** 每格是第幾種豆子；−1 是空的 */ cells: Int16Array; counts: { bead: number; count: number }[] }

export function makePattern(source: HTMLCanvasElement, { cols, colors, dither, cutout }: { cols: number; colors: number; dither: boolean; cutout: boolean }): Pattern {
  const rows = Math.max(1, Math.round((cols * source.height) / source.width))
  // 先縮成整數倍再平均，邊緣比較乾淨
  const { ctx } = newCanvas(cols, rows, true)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, cols, rows)
  const data = ctx.getImageData(0, 0, cols, rows).data
  const labs: Lab[] = Array.from({ length: cols * rows }, (_, i) => oklab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]))
  const empty = new Uint8Array(cols * rows)
  for (let i = 0; i < empty.length; i++) if (data[i * 4 + 3] < 128) empty[i] = 1

  // 去背：從左右兩邊往裡面淹。要跟隔壁那格很接近、跟出發的地方也不能差太多，漸層的背景才淹得過去、又不會漏進圖案裡
  if (cutout) {
    const far = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    const queue: { i: number; from: Lab }[] = []
    const push = (i: number, near: Lab, from: Lab) => {
      if (empty[i] || far(labs[i], near) > 0.04 || far(labs[i], from) > 0.14) return
      empty[i] = 1
      queue.push({ i, from })
    }
    for (let y = 0; y < rows; y++) for (const x of [0, cols - 1]) push(y * cols + x, labs[y * cols + x], labs[y * cols + x])
    while (queue.length) {
      const { i, from } = queue.pop()!
      const x = i % cols
      if (x) push(i - 1, labs[i], from)
      if (x < cols - 1) push(i + 1, labs[i], from)
      if (i >= cols) push(i - cols, labs[i], from)
      if (i < cols * (rows - 1)) push(i + cols, labs[i], from)
    }
  }

  // 先用全部的顏色配一次，留下用最多的幾種，再重配
  const all = BEADS.map((_, i) => i)
  const tally = new Map<number, number>()
  labs.forEach((lab, i) => {
    if (!empty[i]) {
      const b = nearest(lab, all)
      tally.set(b, (tally.get(b) ?? 0) + 1)
    }
  })
  const allowed = [...tally].sort((a, b) => b[1] - a[1]).slice(0, colors).map(([b]) => b)
  const cells = new Int16Array(cols * rows).fill(-1)
  if (allowed.length)
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x
        if (empty[i]) continue
        const b = nearest(labs[i], allowed)
        cells[i] = b
        if (!dither) continue
        const e = labs[i].map((v, k) => (v - LAB[b][k]) * 0.8)
        const spread = (j: number, k: number) => labs[j].forEach((_, c) => (labs[j][c] += e[c] * k))
        if (x + 1 < cols) spread(i + 1, 7 / 16)
        if (y + 1 < rows) {
          if (x) spread(i + cols - 1, 3 / 16)
          spread(i + cols, 5 / 16)
          if (x + 1 < cols) spread(i + cols + 1, 1 / 16)
        }
      }
  const counts = new Map<number, number>()
  for (const b of cells) if (b >= 0) counts.set(b, (counts.get(b) ?? 0) + 1)
  return { cols, rows, cells, counts: [...counts].map(([bead, count]) => ({ bead, count })).sort((a, b) => b.count - a.count) }
}

/** 字要用黑的還是白的才看得清楚 */
const inkOn = (i: number) => (LAB[i][0] > 0.65 ? '#1c1d20' : '#ffffff')

/** 畫圖：beads 是一顆一顆的豆子，chart 是有編號和格線的圖紙。only 只亮其中一種顏色 */
export function drawPattern(p: Pattern, { look, cell, only }: { look: 'beads' | 'chart'; cell: number; only: number | null }): HTMLCanvasElement {
  const pad = look === 'chart' ? cell * 1.4 : 0
  const { canvas, ctx } = newCanvas(p.cols * cell + pad, p.rows * cell + pad)
  ctx.fillStyle = look === 'chart' ? '#ffffff' : '#eceef0'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let y = 0; y < p.rows; y++)
    for (let x = 0; x < p.cols; x++) {
      const b = p.cells[y * p.cols + x]
      const cx = pad + (x + 0.5) * cell
      const cy = pad + (y + 0.5) * cell
      ctx.globalAlpha = only === null || b === only ? 1 : 0.13
      if (look === 'chart') {
        if (b < 0) continue
        ctx.fillStyle = BEADS[b].hex
        ctx.fillRect(cx - cell / 2, cy - cell / 2, cell, cell)
        if (cell >= 18) {
          ctx.fillStyle = inkOn(b)
          ctx.font = `600 ${cell * 0.4}px sans-serif`
          ctx.fillText(BEADS[b].code, cx, cy + 1)
        }
        continue
      }
      if (b < 0) {
        // 沒有豆子的地方是釘板的凸點
        ctx.fillStyle = '#d5d9dd'
        ctx.beginPath()
        ctx.arc(cx, cy, cell * 0.14, 0, 7)
        ctx.fill()
        continue
      }
      ctx.fillStyle = BEADS[b].hex
      ctx.beginPath()
      ctx.arc(cx, cy, cell * 0.49, 0, 7)
      ctx.fill()
      ctx.fillStyle = 'rgba(0,0,0,0.28)'
      ctx.beginPath()
      ctx.arc(cx, cy, cell * 0.19, 0, 7)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'
      ctx.lineWidth = cell * 0.07
      ctx.beginPath()
      ctx.arc(cx, cy, cell * 0.36, Math.PI * 1.05, Math.PI * 1.55)
      ctx.stroke()
    }
  ctx.globalAlpha = 1
  if (look === 'chart') {
    for (let i = 0; i <= p.cols; i++) {
      ctx.strokeStyle = i % 10 === 0 ? '#222222' : i % 5 === 0 ? '#777777' : '#cccccc'
      ctx.lineWidth = i % 10 === 0 ? 2 : 1
      ctx.beginPath()
      ctx.moveTo(pad + i * cell, pad)
      ctx.lineTo(pad + i * cell, pad + p.rows * cell)
      ctx.stroke()
    }
    for (let i = 0; i <= p.rows; i++) {
      ctx.strokeStyle = i % 10 === 0 ? '#222222' : i % 5 === 0 ? '#777777' : '#cccccc'
      ctx.lineWidth = i % 10 === 0 ? 2 : 1
      ctx.beginPath()
      ctx.moveTo(pad, pad + i * cell)
      ctx.lineTo(pad + p.cols * cell, pad + i * cell)
      ctx.stroke()
    }
    ctx.fillStyle = '#444444'
    ctx.font = `600 ${cell * 0.55}px sans-serif`
    for (let i = 10; i <= p.cols; i += 10) ctx.fillText(String(i), pad + (i - 0.5) * cell, pad * 0.55)
    for (let i = 10; i <= p.rows; i += 10) ctx.fillText(String(i), pad * 0.5, pad + (i - 0.5) * cell)
  }
  return canvas
}

/** 印出來帶去買豆子的圖紙：上面是圖、下面是每種顏色要幾顆 */
export function drawSheet(p: Pattern): HTMLCanvasElement {
  const chart = drawPattern(p, { look: 'chart', cell: 26, only: null })
  const width = Math.max(chart.width + 80, 760)
  const per = Math.max(3, Math.floor((width - 80) / 230))
  const lines = Math.ceil(p.counts.length / per)
  const { canvas, ctx } = newCanvas(width, chart.height + 150 + lines * 44)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(chart, (width - chart.width) / 2, 30)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#1c1d20'
  ctx.font = "700 26px 'Noto Sans TC', sans-serif"
  ctx.fillText(`${p.cols} × ${p.rows}，共 ${p.counts.reduce((n, c) => n + c.count, 0)} 顆，${p.counts.length} 種顏色`, 40, chart.height + 72)
  p.counts.forEach(({ bead, count }, i) => {
    const x = 40 + (i % per) * 230
    const y = chart.height + 120 + Math.floor(i / per) * 44
    ctx.fillStyle = BEADS[bead].hex
    ctx.fillRect(x, y - 15, 30, 30)
    ctx.strokeStyle = '#999999'
    ctx.lineWidth = 1
    ctx.strokeRect(x, y - 15, 30, 30)
    ctx.fillStyle = '#1c1d20'
    ctx.font = "500 20px 'Noto Sans TC', sans-serif"
    ctx.fillText(`${BEADS[bead].code} ${BEADS[bead].name} × ${count}`, x + 40, y + 1)
  })
  return canvas
}
