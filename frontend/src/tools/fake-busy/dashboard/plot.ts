// 戰情室的畫圖工具：每張圖都是一個「造圖函式」，拿到亂數、記住自己的資料，回傳每一格怎麼畫
import { cssColor } from '../../kit/canvas'
import type { Rng } from '../../kit/random'
import { colorRamp } from '../../kit/ramp'

export type Point = { x: number; y: number }
export type Frame = {
  c: CanvasRenderingContext2D
  w: number
  h: number
  /** 開始到現在幾秒；使用者不想看動畫（減少動態效果）時走得很慢 */
  t: number
  /** 距離上次畫幾秒 */
  dt: number
  /** 滑鼠在畫布上的位置，不在上面是 null */
  at: Point | null
  /** 立體的圖被拖著轉了多少（弧度） */
  turn: Point
  col: Colors
}
export type Chart = (f: Frame) => void
export type MakeChart = (rng: Rng) => Chart

type Colors = {
  text: string
  muted: string
  line: string
  panel: string
  sun: string
  /** 三個系列的顏色，順序固定 */
  series: readonly [string, string, string]
  up: string
  down: string
  /** 0（冷）到 1（燙） */
  heat: (t: number) => string
  /** −1 到 1，中間是底色 */
  both: (t: number) => string
}

let cached: Colors | undefined
/** 這些顏色在每種主題都一樣，讀一次就好 */
export function colors(): Colors {
  if (cached) return cached
  const get = (name: string) => cssColor(`--dash-${name}`)
  const both = colorRamp([get('cold'), get('panel'), get('hot')])
  cached = {
    text: get('text'),
    muted: get('muted'),
    line: get('line'),
    panel: get('panel'),
    sun: get('sun'),
    series: [get('1'), get('2'), get('3')],
    up: get('up'),
    down: get('down'),
    heat: colorRamp([0, 1, 2, 3, 4, 5, 6].map((i) => get(`heat-${i}`))),
    both: (t) => both((t + 1) / 2),
  }
  return cached
}

export const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k
/** 每秒靠近目標多少，跟畫面更新率無關 */
export const ease = (from: number, to: number, speed: number, dt: number) => to + (from - to) * Math.exp(-speed * dt)
export const bell = (x: number, center: number, width: number) => Math.exp(-(((x - center) / width) ** 2))

/** 在 min 和 max 之間慢慢飄的數字，每叫一次走一步；太靠邊會被拉回來 */
export function wander(rng: Rng, start: number, step: number, min = 0, max = 1) {
  let v = start
  let speed = 0
  return () => {
    speed = speed * 0.86 + (rng.next() - 0.5) * step + ((min + max) / 2 - v) * step * 0.12
    v = clamp(v + speed, min, max)
    return v
  }
}

type TextOptions = {
  color?: string
  size?: number
  align?: CanvasTextAlign
  bold?: boolean
  /** 描一圈底色，疊在圖上也看得清楚 */
  outline?: boolean
  /** 最寬多少，放不下就切掉補「…」，只剩一個字就乾脆不寫 */
  max?: number
}
export function label({ c, col }: Frame, text: string, x: number, y: number, { color = col.muted, size = 10, align = 'left', bold = false, outline = false, max }: TextOptions = {}) {
  c.font = `${bold ? 700 : 400} ${size}px 'JetBrains Mono', 'Noto Sans TC', monospace`
  c.textAlign = align
  c.textBaseline = 'middle'
  if (max !== undefined && c.measureText(text).width > max) {
    let cut = [...text]
    while (cut.length > 0 && c.measureText(cut.join('') + '…').width > max) cut = cut.slice(0, -1)
    if (cut.length < 2) return
    text = cut.join('') + '…'
  }
  if (outline) {
    c.lineWidth = 4
    c.lineJoin = 'round'
    c.strokeStyle = col.panel
    c.strokeText(text, x, y)
  }
  c.fillStyle = color
  c.fillText(text, x, y)
}

/** 折線；get 回傳第 i 點的位置 */
export function trace(c: CanvasRenderingContext2D, n: number, get: (i: number) => readonly [number, number], color: string, width = 2) {
  c.beginPath()
  for (let i = 0; i < n; i++) c.lineTo(...get(i))
  c.strokeStyle = color
  c.lineWidth = width
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.stroke()
}

/** 橫的格線，values 是要標的數字 */
export function rules(f: Frame, values: readonly number[], y: (v: number) => number, left: number, right: number, text: (v: number) => string) {
  f.c.fillStyle = f.col.line
  for (const v of values) f.c.fillRect(left, Math.round(y(v)), right - left, 1)
  for (const v of values) label(f, text(v), left - 6, y(v), { align: 'right' })
}

export function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string | CanvasGradient) {
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fillStyle = color
  c.fill()
}

/** 滑鼠旁邊的小說明，靠邊會自己翻到另一側 */
export function tip(f: Frame, x: number, y: number, lines: readonly string[]) {
  const { c, w, h, col } = f
  c.font = "400 10px 'JetBrains Mono', 'Noto Sans TC', monospace"
  const wide = Math.max(...lines.map((s) => c.measureText(s).width)) + 16
  const tall = lines.length * 15 + 9
  const left = x + 12 + wide > w ? x - 12 - wide : x + 12
  const top = clamp(y - tall / 2, 2, h - tall - 2)
  c.fillStyle = col.panel
  c.strokeStyle = col.muted
  c.lineWidth = 1
  c.beginPath()
  c.roundRect(Math.round(left) + 0.5, Math.round(top) + 0.5, wide, tall, 4)
  c.fill()
  c.stroke()
  lines.forEach((s, i) => label(f, s, left + 8, top + 12.5 + i * 15, { color: i === 0 ? col.text : col.muted }))
}

/** 立體的點投影到畫面上：先繞著直軸轉，再從上往下看。回傳畫面位置和遠近（越大越遠） */
export function camera(w: number, h: number, scale: number, angle: number, pitch: number, distance = 4.2) {
  const [sa, ca, sp, cp] = [Math.sin(angle), Math.cos(angle), Math.sin(pitch), Math.cos(pitch)]
  return (x: number, y: number, z: number): [number, number, number] => {
    const across = x * ca - y * sa
    const away = x * sa + y * ca
    const depth = away * cp - z * sp
    const k = (distance / (distance + depth)) * scale
    return [w / 2 + across * k, h / 2 - (z * cp + away * sp) * k, depth]
  }
}

/** 位數固定的數字，跳動的時候不會左右晃 */
export const comma = (n: number, digits = 0) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
