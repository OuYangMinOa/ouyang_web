/**
 * 拼圖怎麼切：這張圖可以切成幾欄幾列，以及每條切線的凸耳長什麼樣子。
 * 伺服器只存選了哪一種形狀和 seed，其他都在這裡算出來；**改了產生的方法，已經做好的拼圖形狀就會跟著變**。
 */

/** 可以選的形狀；`id` 跟後端 `backend/src/jigsaw.rs` 的 `SHAPES` 一樣 */
export const SHAPES = [
  { id: 'square', name: '方塊' },
  { id: 'classic', name: '經典' },
  { id: 'round', name: '圓頭' },
  { id: 'star', name: '星芒' },
  { id: 'triangle', name: '三角' },
  { id: 'wave', name: '波浪' },
  { id: 'arc', name: '圓弧' },
  { id: 'lace', name: '花邊' },
] as const

export type Shape = (typeof SHAPES)[number]['id']

export type Grid = { cols: number; rows: number }

export const MAX_PIECES = 2000
const MIN_PIECES = 6

/** 這個尺寸的圖可以切成哪些大小，從少到多；每一片都盡量接近正方形 */
export function gridsFor(width: number, height: number): Grid[] {
  const tall = height > width
  const ratio = tall ? height / width : width / height
  const out: Grid[] = []
  for (let short = 2; ; short++) {
    const long = Math.max(2, Math.round(short * ratio))
    const count = short * long
    if (count > MAX_PIECES) break
    if (count >= MIN_PIECES) out.push(tall ? { cols: short, rows: long } : { cols: long, rows: short })
  }
  return out
}

/** 片數最接近 `count` 的切法是第幾個 */
export function nearestGrid(grids: Grid[], count: number): number {
  let best = 0
  grids.forEach((g, i) => {
    const off = (h: Grid) => Math.abs(Math.log((h.cols * h.rows) / count))
    if (off(g) < off(grids[best])) best = i
  })
  return best
}

/** mulberry32：同一個 seed，每個瀏覽器算出來都一樣 */
export function randoms(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 一條邊是幾段接起來的三次貝茲曲線，控制點 [沿著邊, 往旁邊, …]，頭尾是 (0, 0) 和 (1, 0) */
type Curve = Float64Array

/** 幾段 */
const parts = (curve: Curve) => (curve.length - 2) / 6

// ---- 經典 ----

/** 頭、凸耳、尾三段。`head`、`tail` 是兩端的斜度，`size` 是凸耳的大小，`along` 是它在邊上的哪裡，`lift`、`lean` 讓它高一點、歪一點 */
function edge(side: number, head: number, tail: number, size: number, along: number, lift: number, lean: number): Curve {
  const points: [number, number][] = [
    [0, 0],
    [0.2, head],
    [along + lean, -size + lift],
    [along - size, size + lift],
    [along - 2 * size - lean, 3 * size + lift],
    [along + 2 * size - lean, 3 * size + lift],
    [along + size, size + lift],
    [along + lean, -size + lift],
    [0.8, tail],
    [1, 0],
  ]
  return Float64Array.from(points.flatMap(([l, w]) => [l, w * side]))
}

/** 一整條切線上的邊：前一條邊收尾的斜度接到下一條，切線穿過拼片的角時才是順的 */
function line(count: number, random: () => number): Curve[] {
  const spread = (max: number) => (random() * 2 - 1) * max
  const out: Curve[] = []
  let side = random() < 0.5 ? -1 : 1
  let tail = spread(0.04)
  for (let i = 0; i < count; i++) {
    const before = side
    side = random() < 0.5 ? -1 : 1
    const head = side === before ? -tail : tail
    const size = 0.098 + spread(0.01)
    const along = 0.5 + spread(0.05)
    const lift = -0.003 + spread(0.032)
    const lean = spread(0.036)
    tail = spread(0.04)
    out.push(edge(side, head, tail, size, along, lift, lean))
  }
  return out
}

// ---- 其他形狀 ----

/** 前半條邊（一行一段，從 (0, 0) 之後開始寫），後半條是它的鏡子 */
function mirrored(half: number[]): Curve {
  const points = [0, 0, ...half]
  for (let i = half.length - 2; i >= 0; i -= 2) points.push(1 - points[i], points[i + 1])
  return Float64Array.from(points)
}

/** 每種形狀標準的一條邊，往旁邊最多凸 0.3（超過會跑出桌面，見 `board.ts` 的 `EDGE`） */
const PLAIN = {
  // 圓頭：直的邊上一個圓，底下磨圓一點
  round: mirrored([
    0.107, 0, 0.215, 0, 0.322, 0,
    0.345, 0, 0.362, 0.022, 0.356, 0.044,
    0.329, 0.14, 0.401, 0.235, 0.5, 0.235,
  ]),
  star: mirrored([
    0.08, -0.021, 0.16, -0.043, 0.24, -0.064,
    0.267, -0.071, 0.289, -0.062, 0.3, -0.046,
    0.36, 0.039, 0.42, 0.125, 0.48, 0.211,
    0.487, 0.221, 0.493, 0.226, 0.5, 0.226,
  ]),
  triangle: mirrored([
    0.065, 0, 0.13, 0, 0.195, 0,
    0.222, 0, 0.245, 0.01, 0.264, 0.028,
    0.333, 0.093, 0.401, 0.157, 0.47, 0.222,
    0.48, 0.231, 0.49, 0.236, 0.5, 0.236,
  ]),
  wave: mirrored([
    0.07, -0.04, 0.15, -0.068, 0.24, -0.068,
    0.35, -0.068, 0.36, 0.15, 0.5, 0.15,
  ]),
  arc: mirrored([0.154, 0.082, 0.326, 0.125, 0.5, 0.125]),
  lace: mirrored([
    0.01, 0.05, 0.05, 0.092, 0.11, 0.088,
    0.19, 0.082, 0.18, -0.07, 0.285, -0.07,
    0.37, -0.07, 0.445, -0.005, 0.438, 0.06,
    0.432, 0.115, 0.345, 0.14, 0.352, 0.2,
    0.358, 0.245, 0.43, 0.222, 0.5, 0.222,
  ]),
}

/** 這種形狀標準的一條邊 */
const plainEdge = (shape: Exclude<Shape, 'square'>) => (shape === 'classic' ? edge(1, 0, 0, 0.1, 0.5, 0, 0) : PLAIN[shape])

/** 這種形狀標準的一片，上下凸、左右凹，一片是 100 × 100：選形狀時的圖示（SVG 路徑） */
export function emblem(shape: Shape): string {
  if (shape === 'square') return 'M0 0H100V100H0Z'
  const plain = plainEdge(shape)
  const side = (at: (l: number, w: number) => Point) => {
    const points: string[] = []
    for (let i = 2; i < plain.length; i += 2) points.push(at(plain[i], plain[i + 1]).map((v) => (v * 100).toFixed(1)).join(' '))
    return `C${points.join(' ')}`
  }
  return `M0 0${side((l, w) => [l, -w])}${side((l, w) => [1 - w, l])}${side((l, w) => [1 - l, 1 + w])}${side((l, w) => [w, 1 - l])}Z`
}

/** 標準的邊往 `side` 那邊凸，中間挪一點、高一點、歪一點，才不會每一片都一樣 */
const vary = (plain: Curve, side: number, along: number, size: number, lean: number): Curve =>
  plain.map((v, i) => (i % 2 ? v * side * size : v + along * 4 * v * (1 - v) + lean * plain[i + 1]))

/**
 * 一整條切線上的邊，往哪邊凸是隨機的。`turn` 不是 0 就固定一格凸一格凹，從 `turn` 那邊開始：
 * 花邊的角很陡，四片各自轉開才不會撞在一起；碰到圖片邊緣的那一頭沒有別片可以轉，改成直直地走到邊
 */
function others(plain: Curve, count: number, random: () => number, turn: number): Curve[] {
  const spread = (max: number) => (random() * 2 - 1) * max
  const out = Array.from({ length: count }, (_, i) => {
    const side = turn ? (i % 2 ? -turn : turn) : random() < 0.5 ? -1 : 1
    return vary(plain, side, spread(0.035), 1 + spread(0.07), spread(0.1))
  })
  if (turn) {
    for (let i = 3; i < 10; i += 2) {
      out[0][i] = 0
      out[count - 1][plain.length - i] = 0
    }
  }
  return out
}

/** 曲線上的一點；`u` 的整數部分是第幾段 */
function point(curve: Curve, u: number): [number, number] {
  const part = Math.min(parts(curve) - 1, Math.floor(u))
  const t = u - part
  const v = 1 - t
  const k = part * 6
  const [a, b, c, d] = [v * v * v, 3 * v * v * t, 3 * v * t * t, t * t * t]
  return [
    a * curve[k] + b * curve[k + 2] + c * curve[k + 4] + d * curve[k + 6],
    a * curve[k + 1] + b * curve[k + 3] + c * curve[k + 5] + d * curve[k + 7],
  ]
}

const spots = new Map<string, number[]>()

/** 一條邊切成 `n` 小段時取哪些點：照標準的形狀算一次，彎的地方密、直的地方疏。每條邊都取一樣的位置，兩片共用的邊才會貼合 */
function spotsFor(shape: Exclude<Shape, 'square'>, n: number): number[] {
  const key = `${shape} ${n}`
  const known = spots.get(key)
  if (known) return known
  const plain = plainEdge(shape)
  const fine = 900
  const whole = parts(plain)
  const at = Array.from({ length: fine + 1 }, (_, i) => point(plain, (i / fine) * whole))
  const total = [0]
  for (let i = 1; i <= fine; i++) {
    const [dx, dy] = [at[i][0] - at[i - 1][0], at[i][1] - at[i - 1][1]]
    const [ex, ey] = i < fine ? [at[i + 1][0] - at[i][0], at[i + 1][1] - at[i][1]] : [dx, dy]
    const turn = Math.abs(Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey))
    total.push(total[i - 1] + turn + Math.hypot(dx, dy) * 1.5)
  }
  const out = [0]
  for (let i = 1, k = 0; i < n; i++) {
    while (total[k] < (total[fine] * i) / n) k++
    out.push((k / fine) * whole)
  }
  out.push(whole)
  spots.set(key, out)
  return out
}

type Point = [x: number, y: number]

/** 拼片的一條邊：從外框的第幾點開始，頭尾往哪個方向走（切線穿過角落時是順的，隔壁那片的方向一樣） */
type Side = { from: number; head: Point; tail: Point }

/** 拼片的外框，順時針（y 往下）：上、右、下、左四條邊 */
export type Outline = {
  /** [x, y, x, y, …]，單位是片，從整張圖的左上角算；最後一點沒有重複第一點 */
  points: number[]
  sides: Side[]
}

export class Cut {
  readonly cols: number
  readonly rows: number
  readonly shape: Shape
  /** 一條邊要比別的形狀多切幾倍才看不出折角：花邊的彎特別多 */
  readonly bends: number
  /** 橫的切線：第 r 列上緣（r 從 1 開始，最上面是直的）。方塊全部都是直的，這兩個都是空的 */
  private readonly across: Curve[][] = []
  /** 直的切線：第 c 欄左緣 */
  private readonly down: Curve[][] = []

  constructor(cols: number, rows: number, seed: number, shape: Shape = 'classic') {
    this.cols = cols
    this.rows = rows
    this.shape = shape
    this.bends = shape === 'lace' ? 1.7 : 1
    if (shape === 'square') return
    const random = randoms(seed)
    if (shape === 'classic') {
      for (let r = 1; r < rows; r++) this.across[r] = line(cols, random)
      for (let c = 1; c < cols; c++) this.down[c] = line(rows, random)
      return
    }
    // 花邊：上下凸的片旁邊都是左右凸的片
    const turn = shape === 'lace' ? (random() < 0.5 ? -1 : 1) : 0
    for (let r = 1; r < rows; r++) this.across[r] = others(PLAIN[shape], cols, random, r % 2 ? turn : -turn)
    for (let c = 1; c < cols; c++) this.down[c] = others(PLAIN[shape], rows, random, c % 2 ? -turn : turn)
  }

  /** `detail` 是一條邊切成幾小段 */
  outline(piece: number, detail: number): Outline {
    const c = piece % this.cols
    const r = Math.floor(piece / this.cols)
    const points: number[] = []
    const sides: Side[] = []
    const add = (curve: Curve | undefined, back: boolean, at: (l: number, w: number) => Point) => {
      const flat = curve && this.shape !== 'square' ? spotsFor(this.shape, detail).map((u) => point(curve, u)) : [[0, 0], [1, 0]]
      const end = (curve?.length ?? 0) - 4
      const [a, b] = curve ? [[curve[2], curve[3]], [curve[end], curve[end + 1]]] : [[0.5, 0], [0.5, 0]]
      const way = ([l0, w0]: number[], [l1, w1]: number[]): Point => {
        const [x0, y0] = at(l0, w0)
        const [x1, y1] = at(l1, w1)
        return [x1 - x0, y1 - y0]
      }
      const [first, last] = [flat[0], flat[flat.length - 1]]
      if (back) flat.reverse()
      sides.push({
        from: points.length / 2,
        head: back ? way(last, b) : way(first, a),
        tail: back ? way(a, first) : way(b, last),
      })
      // 最後一點是下一條邊的第一點
      for (const [l, w] of flat.slice(0, -1)) points.push(...at(l, w))
    }
    add(this.across[r]?.[c], false, (l, w) => [c + l, r + w])
    add(this.down[c + 1]?.[r], false, (l, w) => [c + 1 + w, r + l])
    add(this.across[r + 1]?.[c], true, (l, w) => [c + l, r + 1 + w])
    add(this.down[c]?.[r], true, (l, w) => [c + w, r + l])
    return { points, sides }
  }

  /** 把所有切線畫到 2D 畫布的路徑上，一片是 `w` × `h` 像素（建立頁的預覽） */
  trace(ctx: Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo' | 'bezierCurveTo'>, w: number, h: number) {
    for (let r = 1; r < this.rows; r++) {
      ctx.moveTo(0, r * h)
      if (!this.across[r]) ctx.lineTo(this.cols * w, r * h)
      this.across[r]?.forEach((k, c) => {
        for (let i = 2; i < k.length; i += 6) {
          ctx.bezierCurveTo((c + k[i]) * w, (r + k[i + 1]) * h, (c + k[i + 2]) * w, (r + k[i + 3]) * h, (c + k[i + 4]) * w, (r + k[i + 5]) * h)
        }
      })
    }
    for (let c = 1; c < this.cols; c++) {
      ctx.moveTo(c * w, 0)
      if (!this.down[c]) ctx.lineTo(c * w, this.rows * h)
      this.down[c]?.forEach((k, r) => {
        for (let i = 2; i < k.length; i += 6) {
          ctx.bezierCurveTo((c + k[i + 1]) * w, (r + k[i]) * h, (c + k[i + 3]) * w, (r + k[i + 2]) * h, (c + k[i + 5]) * w, (r + k[i + 4]) * h)
        }
      })
    }
  }
}
