import { cssColor, newCanvas } from '../kit/canvas'

export type Style = {
  id: string
  name: string
  /** 由淡到濃；空的話用自己的特別畫法 */
  ramp: string
  /** 一個字的寬是高的幾倍 */
  ratio: number
  /** 可以用自己的字 */
  custom?: boolean
}

export const STYLES: Style[] = [
  { id: 'ascii', name: '經典 ASCII', ramp: ' .`:-~+*cxoOX%#@', ratio: 0.55 },
  { id: 'hanzi', name: '國字', ramp: '　一二三王田車重書畫龍龜龘', ratio: 1 },
  { id: 'braille', name: '點字', ramp: '', ratio: 0.55 },
  { id: 'block', name: '色塊', ramp: ' ░▒▓█', ratio: 0.55 },
  { id: 'emoji', name: 'Emoji 方塊', ramp: '', ratio: 1 },
  { id: 'words', name: '用我的字填滿', ramp: '', ratio: 1, custom: true },
]

const SQUARES: [string, number, number, number][] = [
  ['🟥', 221, 46, 68], ['🟧', 244, 144, 12], ['🟨', 253, 203, 88], ['🟩', 120, 177, 89], ['🟦', 85, 172, 238], ['🟪', 170, 142, 214], ['🟫', 193, 105, 79], ['⬛', 49, 55, 61], ['⬜', 230, 231, 232],
]

export type Cells = { cols: number; rows: number; /** 每格的顏色 */ rgb: Uint8ClampedArray; text: string[][] }

type Source = CanvasImageSource & { width?: number }

const scratch = () => newCanvas(1, 1, true)
let small: ReturnType<typeof scratch> | null = null

/** 圖片縮小到一格一個像素，再換成字。invert 是深色背景（亮的地方要用筆畫多的字） */
export function convert(source: Source, sw: number, sh: number, style: Style, { cols, invert, contrast, words, flip }: { cols: number; invert: boolean; contrast: number; words: string; flip?: boolean }): Cells {
  small ??= scratch()
  const rows = Math.max(1, Math.round((cols * style.ratio * sh) / sw))
  // 點字一格有 2×4 個點
  const kx = style.id === 'braille' ? 2 : 1
  const ky = style.id === 'braille' ? 4 : 1
  const w = cols * kx
  const h = rows * ky
  small.canvas.width = w
  small.canvas.height = h
  const ctx = small.ctx
  ctx.imageSmoothingQuality = 'high'
  ctx.save()
  if (flip) {
    ctx.translate(w, 0)
    ctx.scale(-1, 1)
  }
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(source, 0, 0, w, h)
  ctx.restore()
  const data = ctx.getImageData(0, 0, w, h).data

  const light = new Float32Array(w * h)
  let low = 255
  let high = 0
  for (let i = 0; i < light.length; i++) {
    light[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
    low = Math.min(low, light[i])
    high = Math.max(high, light[i])
  }
  // 自動把最暗和最亮拉開，再加上使用者要的對比
  const span = Math.max(30, high - low)
  for (let i = 0; i < light.length; i++) light[i] = Math.max(0, Math.min(1, ((light[i] - low) / span - 0.5) * contrast + 0.5))

  const rgb = new Uint8ClampedArray(cols * rows * 3)
  const text: string[][] = []
  const letters = [...(words.replace(/\s/g, '') || '字')]
  const ramp = [...style.ramp]
  // 點字用誤差擴散，灰色的地方才會有疏密
  if (style.id === 'braille')
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        const v = light[i] > 0.5 ? 1 : 0
        const e = light[i] - v
        light[i] = v
        if (x + 1 < w) light[i + 1] += (e * 7) / 16
        if (y + 1 < h) {
          if (x) light[i + w - 1] += (e * 3) / 16
          light[i + w] += (e * 5) / 16
          if (x + 1 < w) light[i + w + 1] += e / 16
        }
      }
  for (let y = 0; y < rows; y++) {
    const row: string[] = []
    for (let x = 0; x < cols; x++) {
      const at = (y * ky * w + x * kx) * 4
      rgb.set([data[at], data[at + 1], data[at + 2]], (y * cols + x) * 3)
      const v = light[y * ky * w + x * kx]
      const ink = invert ? v : 1 - v
      if (style.id === 'braille') {
        let bits = 0
        ;[[0, 0, 1], [0, 1, 2], [0, 2, 4], [1, 0, 8], [1, 1, 16], [1, 2, 32], [0, 3, 64], [1, 3, 128]].forEach(([dx, dy, bit]) => {
          const on = light[(y * 4 + dy) * w + x * 2 + dx] > 0.5
          if (on === invert) bits |= bit
        })
        row.push(String.fromCharCode(0x2800 + bits))
      } else if (style.id === 'emoji') {
        const [r, g, b] = [data[at], data[at + 1], data[at + 2]]
        row.push(SQUARES.reduce((best, s) => ((s[1] - r) ** 2 * 0.3 + (s[2] - g) ** 2 * 0.59 + (s[3] - b) ** 2 * 0.2 < (best[1] - r) ** 2 * 0.3 + (best[2] - g) ** 2 * 0.59 + (best[3] - b) ** 2 * 0.2 ? s : best))[0])
      } else if (style.custom) row.push(letters[(y * cols + x) % letters.length])
      else row.push(ramp[Math.min(ramp.length - 1, Math.floor(ink * ramp.length))])
    }
    text.push(row)
  }
  return { cols, rows, rgb, text }
}

/** 把字畫到畫布上；color 用原圖的顏色 */
export function paint(cells: Cells, style: Style, { invert, color, cell }: { invert: boolean; color: boolean; cell: number }, canvas: HTMLCanvasElement) {
  const cw = cell * style.ratio
  const w = Math.round(cells.cols * cw)
  const h = Math.round(cells.rows * cell)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')!
  // 成品圖的顏色：深色背景配亮字，或白紙黑字，跟網站主題無關
  const back = invert ? '#0d0f12' : '#ffffff'
  const ink = invert ? '#e9ecef' : '#16181b'
  ctx.fillStyle = back
  ctx.fillRect(0, 0, w, h)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const font = style.ratio === 1 ? cssColor('--sans') : `"Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace`
  ctx.font = `700 ${style.id === 'block' ? cell * 1.02 : cell * (style.ratio === 1 ? 0.96 : style.id === 'ascii' ? 1.12 : 0.98)}px ${font}`
  for (let y = 0; y < cells.rows; y++)
    for (let x = 0; x < cells.cols; x++) {
      const ch = cells.text[y][x]
      if (!ch.trim() || ch === '\u2800') continue
      const i = (y * cells.cols + x) * 3
      const [r, g, b] = [cells.rgb[i], cells.rgb[i + 1], cells.rgb[i + 2]]
      // 用自己的字填滿時，濃淡只能靠顏色
      if (color) ctx.fillStyle = `rgb(${r},${g},${b})`
      else if (style.custom) {
        const v = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
        ctx.fillStyle = invert ? `rgb(${v},${v},${v})` : `rgb(${v * 0.92},${v * 0.92},${v * 0.92})`
      } else ctx.fillStyle = ink
      ctx.fillText(ch, (x + 0.5) * cw, (y + 0.52) * cell)
    }
}

export const toText = (cells: Cells) => cells.text.map((r) => r.join('').trimEnd()).join('\n')
