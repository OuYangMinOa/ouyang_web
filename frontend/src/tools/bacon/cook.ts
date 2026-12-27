// 培根的物理：一片是 41 × 7 個點的軟布（XPBD），受熱會縮。瘦肉縮得比肥肉多、中間縮得比邊緣多，
// 多出來的長度沒地方去，就自己捲成波浪；煮過的地方會定型，翻面以後只剩凸起來的地方碰得到鍋子。
import coarse from './strips/strips.json'

export const NU = 41
export const NV = 7
export const NODES = NU * NV
/** 一片生培根多長、多寬、多厚（公尺） */
export const LONG = 0.176
export const WIDE = 0.036
export const THICK = 0.0024
/** 鍋子裡面的輪廓（半徑、高），跟 `bacon.py` 的 INNER 一樣 */
export const INNER = [[0, 0], [0.1, 0], [0.1075, 0.001], [0.1128, 0.0052], [0.1185, 0.016], [0.126, 0.036], [0.129, 0.0445], [0.132, 0.0465]] as const
export const FLOOR_R = 0.104
export const TABLE = -0.098
/** 盤子正中央（x、z）、紙巾的高度 */
export const PLATE = [0.262, -0.268] as const
export const PAPER = TABLE + 0.013

export type Vec = [number, number, number]
export type Place = 'pan' | 'plate' | 'hand'

/** 手（筷子）夾著一片走的路：每一站在哪裡、花幾秒到 */
export interface Route {
  /** 夾在第幾個點 */
  node: number
  /** 夾住的範圍（隔幾格以內） */
  reach: number
  stops: { at: Vec; time: number }[]
  step: number
  t: number
  from: Vec
  now: Vec
  /** 使用者拖著走：跟著 `now`，沒有終點 */
  free?: boolean
  /** 抓起來的時候，夾住的點離正中央多遠 */
  hold: Float32Array
  then?: () => void
}

export interface Turn {
  t: number
  /** 開始翻的時候每個點的位置 */
  from: Float32Array
  /** 繞哪一條軸 */
  axis: Vec
  mid: Vec
  to: Vec
  way: number
  grip: number
}

/** 放下去：每個點從哪裡到哪裡；離筷子最遠的那一頭先碰到，再一路躺平 */
export interface Lay {
  t: number
  time: number
  from: Float32Array
  goal: Float32Array
  grip: number
  place: 'pan' | 'plate'
  landed: boolean
  then?: () => void
}

export interface Strip {
  id: number
  /** 五條照片裡的哪一條 */
  kind: number
  mirror: boolean
  p: Float32Array
  q: Float32Array
  /** 躺平的樣子（自己的座標：長的那邊是 x） */
  flat: Float32Array
  /** 每個點兩面各熟到哪裡：0 生的，1 剛好，1.5 焦了，2 變成炭 */
  done: Float32Array
  /** 剩多少水分（1～0） */
  wet: Float32Array
  /** 每條線原來多長；彎的地方煮久了會定型 */
  rest: Float32Array
  /** 每條線現在縮到幾成 */
  shrink: Float32Array
  normal: Float32Array
  /** 碰到鍋子多緊（0～1） */
  touch: Float32Array
  /** 哪一面朝上：1 是 A 面 */
  up: number
  place: Place
  /** 越大疊得越上面 */
  order: number
  route: Route | null
  turn: Turn | null
  lay: Lay | null
  /** 剛放下去、剛翻面：滋一大聲 */
  shock: number
  age: number
  flips: number
  still: number
}

const at = (i: number, j: number) => j * NU + i

/** 五種線：直的、橫的、斜的、隔一點的（管彎曲） */
const LINKS = (() => {
  const a: number[] = []
  const b: number[] = []
  const kind: number[] = []
  const add = (x: number, y: number, k: number) => {
    a.push(x)
    b.push(y)
    kind.push(k)
  }
  for (let j = 0; j < NV; j++)
    for (let i = 0; i < NU; i++) {
      if (i + 1 < NU) add(at(i, j), at(i + 1, j), 0)
      if (j + 1 < NV) add(at(i, j), at(i, j + 1), 1)
      if (i + 1 < NU && j + 1 < NV) {
        add(at(i, j), at(i + 1, j + 1), 2)
        add(at(i + 1, j), at(i, j + 1), 2)
      }
      if (i + 2 < NU) add(at(i, j), at(i + 2, j), 3)
      if (j + 2 < NV) add(at(i, j), at(i, j + 2), 4)
    }
  return { a: Uint16Array.from(a), b: Uint16Array.from(b), kind: Uint8Array.from(kind), count: a.length }
})()

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo)

/** 鍋子裡面那一點有多高（只看半徑） */
export function wall(r: number): number {
  for (let i = 1; i < INNER.length; i++) {
    const [r1, y1] = INNER[i]
    if (r <= r1) {
      const [r0, y0] = INNER[i - 1]
      return y0 + ((y1 - y0) * (r - r0)) / (r1 - r0)
    }
  }
  return INNER[INNER.length - 1][1]
}

/** 培根比鍋底長的時候，兩頭順著鍋壁往上爬：離中間 r 的那一點其實在哪裡 */
function climb(r: number): [number, number] {
  if (r <= 0.1) return [r, 0]
  let left = r - 0.1
  for (let i = 2; i < INNER.length; i++) {
    const [r0, y0] = INNER[i - 1]
    const [r1, y1] = INNER[i]
    const l = Math.hypot(r1 - r0, y1 - y0)
    if (left <= l) return [r0 + ((r1 - r0) * left) / l, y0 + ((y1 - y0) * left) / l]
    left -= l
  }
  return [0.131, 0.0455]
}

/** 盤子裡面有多高 */
function dish(r: number): number {
  if (r < 0.072) return PAPER
  if (r < 0.112) return PAPER + ((r - 0.072) / 0.04) ** 1.6 * 0.014
  return TABLE
}

/** 一格一格的高度圖：疊在下面的培根有多高 */
class Heap {
  readonly n: number
  readonly size: number
  readonly x: number
  readonly z: number
  data: Float32Array
  constructor(x: number, z: number, size: number, n: number) {
    this.x = x - size / 2
    this.z = z - size / 2
    this.size = size
    this.n = n
    this.data = new Float32Array(n * n)
  }
  clear() {
    this.data.fill(-1)
  }
  raise(x: number, y: number, z: number) {
    const { n } = this
    const i = Math.floor(((x - this.x) / this.size) * n)
    const j = Math.floor(((z - this.z) / this.size) * n)
    if (i < 0 || j < 0 || i >= n || j >= n) return
    const k = j * n + i
    if (y > this.data[k]) this.data[k] = y
  }
  /** 沒有東西就是 -1 */
  get(x: number, z: number): number {
    const { n } = this
    const i = Math.floor(((x - this.x) / this.size) * n)
    const j = Math.floor(((z - this.z) / this.size) * n)
    return i < 0 || j < 0 || i >= n || j >= n ? -1 : this.data[j * n + i]
  }
}

/** 這一小格每條線要多長、拉多緊（算的時候暫放） */
const WANT = new Float64Array(LINKS.count)
const STIFF = new Float64Array(LINKS.count)
let ids = 0

export class Kitchen {
  strips: Strip[] = []
  /** 火力（0～1）和鍋子現在多熱（跟著火力慢慢變） */
  heat = 0.55
  hot = 0.55
  /** 鍋子裡的油（0～1） */
  oil = 0.16
  /** 燒焦的渣（0～1） */
  crumbs = 0.05
  /** 煮多快：1 大約一面四十秒 */
  speed = 1
  /** 處理器太慢就算粗一點 */
  fine = true
  onLand: (s: Strip, force: number) => void = () => {}

  private heaps = { pan: new Heap(0, 0, 0.29, 58), plate: new Heap(PLATE[0], PLATE[1], 0.26, 52) }
  private last = 1 / 60

  make(kind = Math.floor(Math.random() * coarse.length)): Strip {
    const mirror = Math.random() < 0.5
    const s: Strip = {
      id: ids++,
      kind,
      mirror,
      p: new Float32Array(NODES * 3),
      q: new Float32Array(NODES * 3),
      flat: new Float32Array(NODES * 3),
      done: new Float32Array(NODES * 2),
      wet: new Float32Array(NODES).fill(1),
      rest: new Float32Array(LINKS.count),
      shrink: new Float32Array(LINKS.count).fill(1),
      normal: new Float32Array(NODES * 3),
      touch: new Float32Array(NODES),
      up: 1,
      place: 'hand',
      order: 0,
      route: null,
      turn: null,
      lay: null,
      shock: 0,
      age: 0,
      flips: 0,
      still: 0,
    }
    // 原來的形狀：邊緣不是直的，整片也有一點彎
    const ph = [rand(0, 7), rand(0, 7), rand(0, 7), rand(0, 7)]
    const long = LONG * rand(0.94, 1.06)
    const bow = rand(-0.006, 0.006)
    const taper = rand(-0.12, 0.12)
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const u = i / (NU - 1)
        const v = j / (NV - 1) - 0.5
        const side = v > 0 ? ph[0] : ph[1]
        const wide = WIDE * (1 + 0.07 * Math.sin(u * 9 + side) + 0.04 * Math.sin(u * 21 + side * 2) + taper * (u - 0.5)) * (1 - 0.35 * Math.max(0, Math.abs(u - 0.5) * 2 - 0.93) / 0.07)
        const k = at(i, j) * 3
        s.p[k] = (u - 0.5) * long + 0.003 * Math.sin(v * 5 + ph[2]) * Math.abs(u - 0.5)
        s.p[k + 1] = 0
        s.p[k + 2] = v * wide + bow * Math.sin(u * Math.PI) + 0.0012 * Math.sin(u * 14 + ph[3])
      }
    this.measure(s)
    s.q.set(s.p)
    s.flat.set(s.p)
    this.strips.push(s)
    return s
  }

  private measure(s: Strip) {
    const { a, b, count } = LINKS
    for (let i = 0; i < count; i++) {
      const x = a[i] * 3
      const y = b[i] * 3
      s.rest[i] = Math.hypot(s.p[x] - s.p[y], s.p[x + 1] - s.p[y + 1], s.p[x + 2] - s.p[y + 2])
    }
  }

  /** 擺到某個位置：`turn` 是在桌面上轉幾度，`tilt` 讓它掛著（頭朝上） */
  put(s: Strip, [x, y, z]: Vec, turn: number, hang = false) {
    const c = Math.cos(turn)
    const n = Math.sin(turn)
    for (let i = 0; i < NODES; i++) {
      const k = i * 3
      const [u, v] = [s.p[k], s.p[k + 2]]
      s.p[k] = hang ? x + v * c : x + u * c - v * n
      s.p[k + 1] = hang ? y - (LONG / 2 - u) : y
      s.p[k + 2] = hang ? z + v * n : z + u * n + v * c
    }
    s.q.set(s.p)
  }

  fat(s: Strip, i: number, j: number): number {
    const row = coarse[s.kind][j]
    return row[s.mirror ? NU - 1 - i : i]
  }

  middle(s: Strip): Vec {
    const m: Vec = [0, 0, 0]
    for (let i = 0; i < NODES; i++) for (let k = 0; k < 3; k++) m[k] += s.p[i * 3 + k] / NODES
    return m
  }

  /** 兩面平均多熟：[朝下的, 朝上的] */
  state(s: Strip): [number, number] {
    let a = 0
    let b = 0
    for (let i = 0; i < NODES; i++) {
      a += s.done[i * 2]
      b += s.done[i * 2 + 1]
    }
    return s.up > 0 ? [b / NODES, a / NODES] : [a / NODES, b / NODES]
  }

  /** 夾起來：`node` 是夾在哪個點 */
  grab(s: Strip, node: number, stops: Route['stops'], options: { reach?: number; free?: boolean; then?: () => void } = {}): Route {
    const c = node * 3
    const from: Vec = [s.p[c], s.p[c + 1], s.p[c + 2]]
    const hold = new Float32Array(NODES * 3)
    for (let i = 0; i < NODES; i++) for (let k = 0; k < 3; k++) hold[i * 3 + k] = s.p[i * 3 + k] - from[k]
    if (s.place !== 'hand') this.remember(s)
    s.route = { node, reach: options.reach ?? 1.6, stops, step: 0, t: 0, from, now: [...from], hold, free: options.free, then: options.then }
    s.turn = s.lay = null
    s.place = 'hand'
    this.raise(s)
    this.wake()
    return s.route
  }

  /** 疊到最上面 */
  private raise(s: Strip) {
    s.order = Math.max(0, ...this.strips.map((o) => o.order)) + 1
  }

  /** 長的那條軸朝哪裡（桌面上的角度） */
  angle(s: Strip): number {
    let x = 0
    let z = 0
    for (let j = 0; j < NV; j++) {
      x += s.p[at(NU - 4, j) * 3] - s.p[at(3, j) * 3]
      z += s.p[at(NU - 4, j) * 3 + 2] - s.p[at(3, j) * 3 + 2]
    }
    return Math.atan2(z, x)
  }

  /** 煎過的培根已經定型了：拿起來之前記住它的形狀，放下去才會是同一個樣子 */
  private remember(s: Strip) {
    const m = this.middle(s)
    const a = -this.angle(s)
    const c = Math.cos(a)
    const n = Math.sin(a)
    let low = 1
    for (let i = 0; i < NODES; i++) low = Math.min(low, s.p[i * 3 + 1])
    for (let i = 0; i < NODES; i++) {
      const k = i * 3
      const x = s.p[k] - m[0]
      const z = s.p[k + 2] - m[2]
      s.flat[k] = x * c - z * n
      s.flat[k + 1] = Math.min(s.p[k + 1] - low, 0.02)
      s.flat[k + 2] = x * n + z * c
    }
  }

  /** 放到鍋子或盤子上；`x`、`z` 是正中央，`angle` 是桌面上的角度 */
  lay(s: Strip, place: 'pan' | 'plate', x: number, z: number, angle: number, time = 0.62, then?: () => void) {
    const goal = new Float32Array(NODES * 3)
    const c = Math.cos(angle)
    const n = Math.sin(angle)
    const heap = this.heaps[place]
    for (let i = 0; i < NODES; i++) {
      const k = i * 3
      let gx = x + s.flat[k] * c - s.flat[k + 2] * n
      let gz = z + s.flat[k] * n + s.flat[k + 2] * c
      let floor = 0
      if (place === 'pan') {
        const r = Math.hypot(gx, gz)
        const [to, y] = climb(r)
        if (r > 0.1) {
          gx *= to / r
          gz *= to / r
        }
        floor = y
      } else floor = dish(Math.hypot(gx - PLATE[0], gz - PLATE[1]))
      goal[k] = gx
      goal[k + 1] = Math.max(floor, heap.get(gx, gz)) + THICK * 0.55 + s.flat[k + 1]
      goal[k + 2] = gz
    }
    const grip = s.route ? s.route.node % NU : NU >> 1
    s.route = s.turn = null
    s.lay = { t: 0, time, from: s.p.slice(), goal, grip, place, landed: false, then }
    this.raise(s)
  }

  /** 翻面：繞著長的那條軸轉半圈，先提起來再放下去 */
  flip(s: Strip) {
    if (s.turn || s.route || s.lay) return
    const m = this.middle(s)
    const e = [0, 0, 0]
    for (let j = 0; j < NV; j++)
      for (let k = 0; k < 3; k++) e[k] += s.p[at(NU - 4, j) * 3 + k] - s.p[at(3, j) * 3 + k]
    const l = Math.hypot(e[0], e[2]) || 1
    const axis: Vec = [e[0] / l, 0, e[2] / l]
    // 落下的地方往鍋子中間靠一點，才不會卡在鍋邊
    const r = Math.hypot(m[0], m[2])
    const pull = r > 0.062 ? 0.062 / r : 1
    s.turn = { t: 0, from: s.p.slice(), axis, mid: m, to: [m[0] * pull, 0.006, m[2] * pull], way: m[2] > 0.02 ? 1 : -1, grip: Math.round(rand(NU * 0.42, NU * 0.6)) }
    this.raise(s)
  }

  /** 前進一格 */
  step(dt: number) {
    this.hot += (this.heat - this.hot) * Math.min(1, dt * (this.heat > this.hot ? 0.45 : 0.22))
    const list = [...this.strips].sort((x, y) => x.order - y.order)
    this.heaps.pan.clear()
    this.heaps.plate.clear()
    for (const s of list) {
      s.age += dt
      s.shock = Math.max(0, s.shock - dt * 0.55)
      this.cook(s, dt)
      const n = this.fine ? 3 : 2
      for (let i = 0; i < n; i++) this.move(s, dt / n, i ? 1 : dt / this.last)
      this.face(s)
      if (s.place !== 'hand' && !s.turn && !s.lay) this.pile(s)
    }
    this.last = dt
    // 油慢慢燒掉一點點，不會無限多
    // 煎很久的時候，油和焦屑多到一個程度就不再變多（像有人順手擦一下）
    this.oil = clamp(this.oil - dt * (0.0006 * this.hot + 0.04 * Math.max(0, this.oil - 0.6)), 0.1, 1)
    this.crumbs -= dt * 0.01 * Math.max(0, this.crumbs - 0.35)
  }

  /** 疊在上面的培根會撞到它：把它畫進高度圖 */
  private pile(s: Strip) {
    const heap = s.place === 'plate' ? this.heaps.plate : this.heaps.pan
    const { p } = s
    for (let j = 0; j < NV - 1; j++)
      for (let i = 0; i < NU - 1; i++) {
        const a = at(i, j) * 3
        const b = at(i + 1, j + 1) * 3
        for (const t of [0.25, 0.75]) heap.raise(p[a] + (p[b] - p[a]) * t, p[a + 1] + (p[b + 1] - p[a + 1]) * t + THICK * 0.6, p[a + 2] + (p[b + 2] - p[a + 2]) * t)
      }
  }

  private cook(s: Strip, dt: number) {
    if (s.place !== 'pan' || s.lay || s.turn) return
    const { done, wet, touch, normal } = s
    const hot = this.hot
    // 溫度低的時候幾乎不會上色
    const rate = ((this.speed * dt) / 40) * (hot < 0.06 ? 0 : 0.18 + 2.1 * hot * hot)
    let sum = 0
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const k = at(i, j)
        const down = normal[k * 3 + 1] > 0 ? 1 : 0
        const f = this.fat(s, i, j)
        const edge = j === 0 || j === NV - 1 || i === 0 || i === NU - 1 ? 1.12 : 1
        // 貼著鍋底的熟得快；沒貼到的靠油和蒸氣
        // 金黃以後慢下來，才有時間翻面
        const under = rate * (0.3 + 0.95 * touch[k]) * edge * (1.08 - 0.16 * f) * (1 - 0.42 * smooth(0.95, 1.15, done[k * 2 + down]))
        done[k * 2 + down] += under
        done[k * 2 + 1 - down] += rate * 0.2
        wet[k] = Math.max(0, wet[k] - rate * (0.55 + 0.75 * touch[k]) * (0.25 + wet[k]))
        sum += under * f
        if (done[k * 2 + down] > 2.2) done[k * 2 + down] = 2.2
      }
    this.oil = Math.min(1, this.oil + (sum / NODES) * 0.24)
    const burnt = done.reduce((n, v) => n + (v > 1.35 ? 1 : 0), 0) / (NODES * 2)
    this.crumbs = clamp(this.crumbs + rate * (0.03 + burnt * 0.5), 0, 1)
  }

  /** 越熟縮越短；彎著煮的地方會定型 */
  private tighten(s: Strip, dt: number) {
    const { a, b, kind, count } = LINKS
    const { done, rest, shrink, p } = s
    const live = s.place === 'pan'
    for (let l = 0; l < count; l++) {
      const x = a[l]
      const y = b[l]
      const k = kind[l]
      const c = smooth(0.02, 1.05, (done[x * 2] + done[x * 2 + 1] + done[y * 2] + done[y * 2 + 1]) / 4)
      const j = Math.floor(x / NU)
      const i = x - j * NU
      const f = this.fat(s, i, j)
      // 中間拉得緊、邊邊鬆鬆的
      const v = Math.abs((j + (k === 1 ? 0.5 : 0)) / (NV - 1) - 0.5) * 2
      const edge = 1.18 - 0.62 * v * v
      const less = k === 0 || k === 3 ? (0.28 - 0.1 * f) * edge : k === 1 || k === 4 ? 0.16 + 0.07 * f : (0.23 - 0.04 * f) * edge
      shrink[l] = 1 - less * c
      if (live && k >= 3 && c > 0.12) {
        const d = Math.sqrt((p[x * 3] - p[y * 3]) ** 2 + (p[x * 3 + 1] - p[y * 3 + 1]) ** 2 + (p[x * 3 + 2] - p[y * 3 + 2]) ** 2) / shrink[l]
        rest[l] += (clamp(d, rest[l] * 0.8, rest[l] * 1.02) - rest[l]) * Math.min(1, dt * this.speed * 0.32 * c * (0.2 + this.hot))
      }
    }
  }

  /** `pace`：這一格比上一格長多少，速度才不會跟著忽快忽慢 */
  private move(s: Strip, dt: number, pace: number) {
    if (s.place === 'plate' && s.still > 1.2 && !s.lay) return
    this.tighten(s, dt)
    const { p, q, wet, done, touch, normal } = s
    const { a, b, kind, count } = LINKS
    const held = s.route
    const led = s.turn || s.lay
    const drag = pace * Math.exp(-dt * (held ? 5 : s.place === 'pan' ? 3.2 : 4))
    const hot = s.place === 'pan' ? this.hot : 0
    const g = 9.8 * dt * dt
    let speed = 0
    for (let k = 0; k < NODES; k++) {
      const i = k * 3
      const vx = (p[i] - q[i]) * drag
      const vy = (p[i + 1] - q[i + 1]) * drag
      const vz = (p[i + 2] - q[i + 2]) * drag
      speed += vx * vx + vy * vy + vz * vz
      q[i] = p[i]
      q[i + 1] = p[i + 1]
      q[i + 2] = p[i + 2]
      let lift = 0
      if (hot > 0.05 && !held && !led) {
        // 底下的水蒸氣一直把它頂起來一點點；下面比上面熟的時候邊緣會往上翹
        const down = normal[i + 1] > 0 ? 1 : 0
        const curl = clamp(done[k * 2 + down] - done[k * 2 + 1 - down], 0, 0.7)
        const col = k % NU
        const row = (k - col) / NU
        const rim = Math.max(Math.abs(row / (NV - 1) - 0.5) * 2, Math.abs(col / (NU - 1) - 0.5) * 2 - 0.06)
        lift = curl * 1.15 * rim * rim * rim + (Math.random() < 0.05 ? wet[k] * hot * 26 * touch[k] * Math.random() : 0)
      }
      p[i] += clamp(vx, -0.02, 0.02)
      p[i + 1] += clamp(vy, -0.02, 0.02) - g * (1 - lift)
      p[i + 2] += clamp(vz, -0.02, 0.02)
    }
    // 疊在一起的時候會一直有看不見的小抖動，也算停下來了
    s.still = speed / NODES < 6e-9 ? s.still + dt : 0

    if (s.turn) this.swing(s, dt)
    if (s.lay) this.settle(s, s.lay, dt)
    if (held) this.carry(s, held, dt)

    // 越熟越硬
    const crisp = smooth(0.35, 1.05, (this.state(s)[0] + this.state(s)[1]) / 2)
    const soft = [0.95, 0.9, 0.55, 0.16 + 0.44 * crisp, 0.2 + 0.4 * crisp]
    const { rest, shrink } = s
    for (let l = 0; l < count; l++) {
      WANT[l] = rest[l] * shrink[l]
      STIFF[l] = soft[kind[l]] * 0.5
    }
    const rounds = held ? 9 : 5
    for (let r = 0; r < rounds; r++) {
      const back = r & 1
      for (let n = 0; n < count; n++) {
        const l = back ? count - 1 - n : n
        const x = a[l] * 3
        const y = b[l] * 3
        const dx = p[y] - p[x]
        const dy = p[y + 1] - p[x + 1]
        const dz = p[y + 2] - p[x + 2]
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9
        const k = (1 - WANT[l] / d) * STIFF[l]
        p[x] += dx * k
        p[x + 1] += dy * k
        p[x + 2] += dz * k
        p[y] -= dx * k
        p[y + 1] -= dy * k
        p[y + 2] -= dz * k
      }
      if (held) this.pin(s, held)
      this.collide(s)
    }
  }

  private collide(s: Strip) {
    const { p, q, touch } = s
    const half = THICK * 0.55
    const over = s.place === 'hand'
    for (let k = 0; k < NODES; k++) {
      const i = k * 3
      const x = p[i]
      const z = p[i + 2]
      const y = p[i + 1]
      // 一秒算幾百萬次，Math.hypot 太慢
      const r = Math.sqrt(x * x + z * z)
      touch[k] *= 0.8
      let floor = TABLE
      if (r < 0.1335) {
        // 鍋壁很陡：離牆太近就往中間推
        const lim = r > FLOOR_R ? this.inside(y - half) : 1
        if (r > lim && y > -0.004) {
          const m = lim / r
          p[i] = x * m
          p[i + 2] = z * m
        }
        const rr = Math.min(r, lim)
        floor = rr > 0.1 ? Math.min(wall(rr), 0.012) : 0
        const h = this.heaps.pan.get(p[i], p[i + 2])
        if (h > floor && y > h - 0.012) floor = h
      } else if (r < 0.16 && y < 0.05) {
        floor = 0.0465
      } else if ((x - PLATE[0]) ** 2 + (z - PLATE[1]) ** 2 < 0.116 ** 2) {
        floor = dish(Math.sqrt((x - PLATE[0]) ** 2 + (z - PLATE[1]) ** 2))
        const h = this.heaps.plate.get(x, z)
        if (h > floor) floor = h
      } else if (x > -0.16 && x < 0.2 && z > -0.145 && z < 0.15) floor = TABLE + 0.064
      const gap = y - half - floor
      if (gap < 0) {
        p[i + 1] = floor + half
        // 有油，滑滑的
        const mu = s.place === 'plate' ? 0.5 : over ? 0.12 : 0.22
        p[i] += (q[i] - p[i]) * mu
        p[i + 2] += (q[i + 2] - p[i + 2]) * mu
      }
      if (gap < 0.0026) touch[k] = Math.max(touch[k], 1 - Math.max(0, gap) / 0.0026)
    }
  }

  /** 照著 `goal` 一路躺平 */
  private settle(s: Strip, w: Lay, dt: number) {
    w.t += dt / w.time
    const { p } = s
    const { from, goal, grip } = w
    const span = Math.max(grip, NU - 1 - grip)
    for (let k = 0; k < NODES; k++) {
      const near = 1 - Math.abs((k % NU) - grip) / span
      const e = smooth(0, 1, clamp(w.t * 1.55 - near * 0.55, 0, 1))
      const f = 0.16 + 0.3 * e
      for (let h = 0; h < 3; h++) p[k * 3 + h] += (from[k * 3 + h] + (goal[k * 3 + h] - from[k * 3 + h]) * e - p[k * 3 + h]) * f
    }
    if (w.t > 0.5 && !w.landed) {
      w.landed = true
      s.place = w.place
      s.shock = w.place === 'pan' ? 1 : 0
      this.onLand(s, 1)
    }
    if (w.t < 1.02) return
    s.lay = null
    s.q.set(p)
    w.then?.()
  }

  /** 高度 y 的地方，鍋子裡面的半徑 */
  private inside(y: number): number {
    if (y <= 0.001) return 0.1068
    for (let i = 3; i < INNER.length; i++) {
      const [r1, y1] = INNER[i]
      if (y <= y1) {
        const [r0, y0] = INNER[i - 1]
        return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0) - 0.0008
      }
    }
    return 1
  }

  /** 翻面的時候每個點該去哪裡：越靠近筷子的地方越聽話 */
  private swing(s: Strip, dt: number) {
    const w = s.turn!
    w.t += dt / 0.92
    const { p } = s
    const { from, axis, mid, to, way, grip } = w
    const e = smooth(0, 1, w.t)
    const floppy = 1 - smooth(0.3, 0.9, (this.state(s)[0] + this.state(s)[1]) / 2)
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const k = at(i, j) * 3
        const far = Math.abs(i - grip) / NU
        const t = clamp(w.t * 1.25 - far * 0.42 * (0.4 + floppy), 0, 1)
        const a = smooth(0, 1, t) * Math.PI * way
        const x = from[k] - mid[0]
        const y = from[k + 1] - mid[1]
        const z = from[k + 2] - mid[2]
        // 繞著 axis 轉（Rodrigues）
        const c = Math.cos(a)
        const n = Math.sin(a)
        const dot = x * axis[0] + z * axis[2]
        const rx = x * c + -axis[2] * y * n + axis[0] * dot * (1 - c)
        const ry = y * c + (axis[2] * x - axis[0] * z) * n
        const rz = z * c + axis[0] * y * n + axis[2] * dot * (1 - c)
        const high = 0.05 * Math.sin(Math.PI * clamp(t, 0, 1)) + 0.012 * smooth(0, 0.25, t) - far * far * 0.09 * (0.25 + floppy) * Math.sin(Math.PI * t)
        const g = [mid[0] + (to[0] - mid[0]) * e + rx, Math.max(mid[1] + (to[1] - mid[1]) * e + ry + high, 0.0015), mid[2] + (to[2] - mid[2]) * e + rz]
        const f = 0.3 - 0.16 * far
        for (let h = 0; h < 3; h++) p[k + h] += (g[h] - p[k + h]) * f
      }
    if (w.t < 1.02) return
    s.turn = null
    s.flips++
    s.shock = 0.75
    s.q.set(p)
    // 最後一小段是掉下去的
    for (let i = 0; i < NODES; i++) s.q[i * 3 + 1] += 0.0012
    this.onLand(s, 0.7)
  }

  private carry(s: Strip, r: Route, dt: number) {
    if (r.free) return
    const stop = r.stops[r.step]
    r.t += dt / stop.time
    const e = smooth(0, 1, r.t)
    for (let k = 0; k < 3; k++) r.now[k] = r.from[k] + (stop.at[k] - r.from[k]) * e
    if (r.t < 1) return
    r.step++
    r.t = 0
    r.from = [...r.now]
    if (r.step < r.stops.length) return
    s.route = null
    r.then?.()
  }

  /** 筷子夾住的那幾個點跟著手 */
  private pin(s: Strip, r: Route) {
    const { p } = s
    const ci = r.node % NU
    const cj = (r.node - ci) / NU
    for (let j = 0; j < NV; j++)
      for (let i = Math.max(0, ci - 2); i <= Math.min(NU - 1, ci + 2); i++) {
        const d = Math.hypot(i - ci, (j - cj) * 0.55)
        if (d > r.reach) continue
        const k = at(i, j) * 3
        const f = 1 - 0.35 * (d / r.reach)
        for (let h = 0; h < 3; h++) p[k + h] += (r.now[h] + r.hold[k + h] * 0.86 - p[k + h]) * f
      }
  }

  /** 每個點的法線（A 面那邊），順便看現在哪一面朝上 */
  private face(s: Strip) {
    const { p, normal } = s
    let up = 0
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const l = at(Math.max(0, i - 1), j) * 3
        const r = at(Math.min(NU - 1, i + 1), j) * 3
        const u = at(i, Math.max(0, j - 1)) * 3
        const d = at(i, Math.min(NV - 1, j + 1)) * 3
        const ax = p[r] - p[l]
        const ay = p[r + 1] - p[l + 1]
        const az = p[r + 2] - p[l + 2]
        const bx = p[d] - p[u]
        const by = p[d + 1] - p[u + 1]
        const bz = p[d + 2] - p[u + 2]
        // 橫的 × 直的反過來，平放的時候 A 面朝上
        const nx = by * az - bz * ay
        const ny = bz * ax - bx * az
        const nz = bx * ay - by * ax
        const n = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
        const k = at(i, j) * 3
        normal[k] = nx / n
        normal[k + 1] = ny / n
        normal[k + 2] = nz / n
        up += ny / n
      }
    s.up = up >= 0 ? 1 : -1
  }

  /** 盤子上少了一片：其他的重新掉下來疊好 */
  private wake() {
    for (const s of this.strips) s.still = 0
  }

  remove(s: Strip) {
    this.wake()
    this.strips.splice(this.strips.indexOf(s), 1)
  }
}
