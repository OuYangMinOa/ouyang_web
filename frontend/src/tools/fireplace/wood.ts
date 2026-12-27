// 木柴：怎麼掉、怎麼疊、怎麼燒。
//
// 每根木柴是一根有粗細的棍子（兩個端點），用位置修正的方式算碰撞（PBD）：先照速度移動，再把疊在一起的推開。
// 燒的過程：著火（`lit`）→ 冒木煤氣、表面焦黑 → 裂開發紅、變細 → 斷成兩截 → 塌進炭火裡變成餘燼（`embers`）。
import type { Wood as Fuel } from './fire'

export type Vec = [number, number, number]

/** 一根木柴原本的樣子（`wood/logs.bin` 的表頭） */
export interface Kind {
  name: string
  length: number
  radius: number
}

export interface Log {
  id: number
  kind: number
  a: Vec
  b: Vec
  va: Vec
  vb: Vec
  /** 現在多粗；燒了會變細 */
  r: number
  full: number
  length: number
  /** 繞著長邊轉了幾度（弧度）、轉多快 */
  roll: number
  turn: number
  /** 是整根的哪一段（斷掉的是 0～0.5 這樣） */
  part: [number, number]
  /** 著火的程度、燒掉多少，都是 0～1 */
  lit: number
  burn: number
  /** 要燒幾秒 */
  life: number
  /** 燒到多少會斷；0 是不會 */
  snap: number
  /** 拿在手上或是飛過去的路上：不受重力 */
  held: boolean
  /** 剛剛撞得多大力，拿來出聲 */
  hit: number
  rest: number
}

/** 爐膛：柴架的上緣、柱子的高度、四面牆。跟 `scripts/calm/fireplace.py` 的一樣 */
const GRATE = { top: 0.107, x: 0.345, back: -0.2, front: 0.19, post: 0.2 }
const WALL = { x: 0.462, back: -0.25, ash: 0.03 }
const GRAVITY = 9.8
const STEPS = 6

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const ease = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const mixed = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** 兩條線段最近的地方：各自在多少的位置 */
function nearest(a: Vec, b: Vec, c: Vec, d: Vec): [number, number] {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]]
  const w = [a[0] - c[0], a[1] - c[1], a[2] - c[2]]
  const uu = u[0] * u[0] + u[1] * u[1] + u[2] * u[2] || 1e-9
  const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1e-9
  const uv = u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  const uw = u[0] * w[0] + u[1] * w[1] + u[2] * w[2]
  const vw = v[0] * w[0] + v[1] * w[1] + v[2] * w[2]
  const den = uu * vv - uv * uv
  let s = den > 1e-9 ? clamp((uv * vw - vv * uw) / den, 0, 1) : 0.5
  const t = clamp((uv * s + vw) / vv, 0, 1)
  s = clamp((uv * t - uw) / uu, 0, 1)
  return [s, t]
}

export interface Happening {
  /** 撞到東西、斷掉、燒完掉下去 */
  kind: 'thud' | 'snap' | 'fall'
  at: Vec
  /** 0～1 */
  force: number
}

export class Pile {
  logs: Log[] = []
  /** 炭火床多旺（0～1） */
  embers = 0.75
  happened: Happening[] = []
  private kinds: Kind[]
  private next = 1
  private order: number

  constructor(kinds: Kind[]) {
    this.kinds = kinds
    this.order = Math.floor(Math.random() * kinds.length)
  }

  /** 做一根新的。`dir` 是長邊的方向 */
  make(at: Vec, dir: Vec, options: Partial<Log> = {}): Log {
    const kind = options.kind ?? this.order++ % this.kinds.length
    const k = this.kinds[kind]
    const part = options.part ?? [0, 1]
    const length = k.length * (part[1] - part[0])
    const n = Math.hypot(...dir) || 1
    // 端點往內縮一個半徑：棍子的兩頭是圓的
    const half = Math.max(0.02, length / 2 - k.radius * 0.7) / n
    const log: Log = {
      id: this.next++,
      kind,
      a: [at[0] - dir[0] * half, at[1] - dir[1] * half, at[2] - dir[2] * half],
      b: [at[0] + dir[0] * half, at[1] + dir[1] * half, at[2] + dir[2] * half],
      va: [0, 0, 0],
      vb: [0, 0, 0],
      r: k.radius,
      full: k.radius,
      length: half * 2 * n,
      roll: Math.random() * Math.PI * 2,
      turn: 0,
      part,
      lit: 0,
      burn: 0,
      life: 150 + 1700 * k.radius + Math.random() * 40,
      snap: 0.58 + Math.random() * 0.16,
      held: false,
      hit: 0,
      rest: 0,
      ...options,
    }
    log.r = this.width(log)
    this.logs.push(log)
    return log
  }

  private width(l: Log) {
    return l.full * (1 - 0.42 * ease(0.25, 1, l.burn))
  }

  /** 還有多少可以燒（根數） */
  get fuel() {
    return this.logs.reduce((n, l) => n + (l.held ? 0 : (l.part[1] - l.part[0]) * Math.max(0, 1 - l.burn / 0.72)), 0)
  }

  /** 火有多大（0～1 左右） */
  get blaze() {
    return this.logs.reduce((n, l) => n + this.gas(l) * (l.part[1] - l.part[0]), 0)
  }

  /** 一根木柴現在冒多少木煤氣 */
  gas(l: Log) {
    return l.lit * (0.35 + 0.65 * ease(0, 0.06, l.burn)) * (1 - 0.86 * ease(0.42, 0.86, l.burn)) * (1 - ease(0.93, 1, l.burn))
  }

  /** 給火焰模擬用 */
  fuels(): Fuel[] {
    const list = this.logs.map((l) => ({ a: l.a, b: l.b, r: l.r, gas: l.held ? 0 : this.gas(l) }))
    // 燒得旺的排前面，超過數量時丟掉的才是快燒完的
    return list.sort((p, q) => q.gas - p.gas)
  }

  /** 用火柴點：最下面的幾根馬上著火 */
  light() {
    this.embers = Math.max(this.embers, 0.35)
    for (const l of this.logs) if (!l.held) l.lit = Math.max(l.lit, 0.55)
  }

  /** 用火鉗推：離 `at` 近的往 `push` 的方向動 */
  poke(at: Vec, push: Vec, reach = 0.09): number {
    let touched = 0
    for (const l of this.logs) {
      if (l.held) continue
      const [s] = nearest(l.a, l.b, at, [at[0], at[1], at[2] + 1e-4])
      const p = mixed(l.a, l.b, s)
      // 火鉗從前面伸進去，深度不計較
      const d = Math.hypot(p[0] - at[0], p[1] - at[1]) - l.r
      if (d > reach * 0.4) continue
      const k = 1 - Math.max(0, d) / (reach * 0.4)
      touched = Math.max(touched, k)
      l.rest = 0
      for (let i = 0; i < 3; i++) {
        l.va[i] += push[i] * k * (1.4 - s)
        l.vb[i] += push[i] * k * (0.4 + s)
      }
    }
    return touched
  }

  // ───────────── 掉下來、疊起來 ─────────────

  private ground(x: number, z: number, r: number) {
    const inside = Math.min(ease(GRATE.x + r, GRATE.x, Math.abs(x)), ease(GRATE.back - 0.03, GRATE.back + 0.01, z), ease(GRATE.front + 0.05, GRATE.front + 0.02, z))
    const ash = z > 0.25 ? 0 : WALL.ash
    return ash + (GRATE.top - ash) * inside
  }

  move(dt: number) {
    const h = Math.min(dt, 1 / 30) / STEPS
    const { logs } = this
    for (let step = 0; step < STEPS; step++) {
      const before = logs.map((l) => [...l.a, ...l.b])
      for (const l of logs) {
        if (l.held) continue
        for (const [p, v] of [[l.a, l.va], [l.b, l.vb]] as const) {
          v[1] -= GRAVITY * h
          for (let i = 0; i < 3; i++) p[i] += v[i] * h
        }
      }
      for (let round = 0; round < 3; round++) {
        for (let i = 0; i < logs.length; i++) {
          this.bounds(logs[i])
          for (let j = i + 1; j < logs.length; j++) this.apart(logs[i], logs[j])
        }
        for (const l of logs) this.stiff(l)
      }
      logs.forEach((l, n) => {
        if (l.held) return
        const o = before[n]
        const slow = l.hit > 0 ? 0.86 : 0.998
        let fast = 0
        for (let i = 0; i < 3; i++) {
          const was = i === 1 ? Math.min(l.va[1], l.vb[1]) : 0
          l.va[i] = clamp(((l.a[i] - o[i]) / h) * slow, -4, 4)
          l.vb[i] = clamp(((l.b[i] - o[i + 3]) / h) * slow, -4, 4)
          // 往下的速度突然沒了＝落地
          if (i === 1 && was < -0.9 && Math.min(l.va[1], l.vb[1]) > was * 0.4) this.happened.push({ kind: 'thud', at: mixed(l.a, l.b, 0.5), force: clamp(-was / 3, 0.1, 1) })
          fast = Math.max(fast, Math.abs(l.va[i]), Math.abs(l.vb[i]))
        }
        // 往旁邊滾：滑多少就轉多少
        const mx = l.b[0] - l.a[0], mz = l.b[2] - l.a[2]
        const n2 = Math.hypot(mx, mz) || 1
        const side = ((l.va[0] + l.vb[0]) * -mz + (l.va[2] + l.vb[2]) * mx) / 2 / n2
        l.turn += ((l.hit > 0 ? side / l.r : l.turn) - l.turn) * 0.3
        l.roll += l.turn * h
        l.rest = fast < 0.06 ? l.rest + h : 0
        // 停了就黏住，不會一直抖
        if (l.rest > 0.4) {
          for (let i = 0; i < 3; i++) l.va[i] = l.vb[i] = 0
          l.a.splice(0, 3, o[0], o[1], o[2])
          l.b.splice(0, 3, o[3], o[4], o[5])
          l.turn = 0
        }
        l.hit = 0
      })
    }
  }

  private push(l: Log, s: number, n: Vec, depth: number, rub: number) {
    if (l.held || depth <= 0) return
    const wa = 1 - s, wb = s
    const w = wa * wa + wb * wb
    for (let i = 0; i < 3; i++) {
      l.a[i] += (n[i] * depth * wa) / w
      l.b[i] += (n[i] * depth * wb) / w
    }
    l.hit = Math.max(l.hit, depth)
    // 摩擦：把沿著表面滑的一部分拿掉
    for (const [p, v, k] of [[l.a, l.va, wa], [l.b, l.vb, wb]] as const) {
      const h = 1 / 60 / STEPS
      const vn = v[0] * n[0] + v[1] * n[1] + v[2] * n[2]
      const most = rub * k
      for (let i = 0; i < 3; i++) p[i] -= (v[i] - vn * n[i]) * h * most
    }
  }

  private bounds(l: Log) {
    if (l.held) return
    for (const s of [0, 0.5, 1]) {
      const p = mixed(l.a, l.b, s)
      this.push(l, s, [0, 1, 0], this.ground(p[0], p[2], l.r) + l.r - p[1], 0.5)
      this.push(l, s, [0, 0, 1], WALL.back + l.r - p[2], 0.2)
      this.push(l, s, [-1, 0, 0], p[0] - (WALL.x - l.r), 0.2)
      this.push(l, s, [1, 0, 0], -p[0] - (WALL.x - l.r), 0.2)
      // 前面翹起來的柱子；高過柱子的也不會滾出爐口
      const low = p[1] < GRATE.post + 0.02 && Math.abs(p[0]) < 0.4
      this.push(l, s, [0, 0, -1], p[2] - (low ? GRATE.front - l.r : 0.225 - l.r * 0.5), 0.2)
    }
  }

  private apart(p: Log, q: Log) {
    if (p.held && q.held) return
    if (p.held || q.held) return
    const [s, t] = nearest(p.a, p.b, q.a, q.b)
    const a = mixed(p.a, p.b, s), b = mixed(q.a, q.b, t)
    const d: Vec = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    const l = Math.hypot(...d)
    const deep = p.r + q.r - l
    if (deep <= 0) return
    const n: Vec = l > 1e-5 ? [d[0] / l, d[1] / l, d[2] / l] : [0, 1, 0]
    this.push(p, s, n, deep / 2, 0.4)
    this.push(q, t, [-n[0], -n[1], -n[2]], deep / 2, 0.4)
  }

  private stiff(l: Log) {
    const d: Vec = [l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]]
    const n = Math.hypot(...d) || 1e-6
    const k = (n - l.length) / n / 2
    for (let i = 0; i < 3; i++) {
      l.a[i] += d[i] * k
      l.b[i] -= d[i] * k
    }
  }

  // ───────────── 燒 ─────────────

  /** `rate`：燒多快（1 是正常）；`blow`：有沒有人在搧（0～1） */
  burn(dt: number, rate: number, blow: number) {
    const { logs } = this
    let feed = 0
    for (const l of logs) {
      if (l.held) continue
      // 旁邊的火和下面的炭烤著它
      let warm = this.embers * 1.1 * ease(0.3, 0.05, Math.min(l.a[1], l.b[1]) - GRATE.top)
      for (const o of logs) {
        if (o === l || o.held || o.lit < 0.2) continue
        const [s, t] = nearest(l.a, l.b, o.a, o.b)
        const p = mixed(l.a, l.b, s), q = mixed(o.a, o.b, t)
        const gap = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - l.r - o.r
        warm += o.lit * 0.5 * ease(0.08, 0, gap)
      }
      warm = Math.min(1.4, warm)
      l.lit = clamp(l.lit + dt * (warm > 0.22 ? (0.05 + 0.13 * warm) * (0.4 + l.lit * 1.6) : -0.02) * (1 + blow * 2), 0, 1)
      l.burn += (dt * rate * l.lit * (0.6 + 0.4 * Math.min(1, warm)) * (1 + blow * 1.5)) / l.life
      l.r = this.width(l)
      feed += l.lit * (l.part[1] - l.part[0]) * ease(0.05, 0.4, l.burn)
    }
    const goal = Math.min(1, feed * 0.42)
    this.embers += (goal - this.embers) * dt * (goal > this.embers ? 0.035 : 0.011) * rate * (1 + blow)

    for (const l of [...logs]) {
      if (l.held) continue
      if (l.snap && l.burn > l.snap && l.part[1] - l.part[0] > 0.6) this.split(l)
      else if (l.burn >= 1) {
        logs.splice(logs.indexOf(l), 1)
        this.embers = Math.min(1, this.embers + 0.1 * (l.part[1] - l.part[0]))
        this.happened.push({ kind: 'fall', at: mixed(l.a, l.b, 0.5), force: 0.4 })
      }
    }
  }

  private split(l: Log) {
    const { logs } = this
    const mid = mixed(l.a, l.b, 0.5)
    const at = 0.42 + Math.random() * 0.16
    const dir: Vec = [(l.b[0] - l.a[0]) / l.length, (l.b[1] - l.a[1]) / l.length, (l.b[2] - l.a[2]) / l.length]
    logs.splice(logs.indexOf(l), 1)
    const u = l.part[0] + (l.part[1] - l.part[0]) * at
    const same = { kind: l.kind, roll: l.roll, lit: l.lit, burn: l.burn, life: l.life, snap: 0 }
    const p = this.make(mixed(l.a, l.b, at / 2), dir, { ...same, part: [l.part[0], u] })
    const q = this.make(mixed(l.a, l.b, (1 + at) / 2), dir, { ...same, part: [u, l.part[1]], life: l.life * (0.9 + Math.random() * 0.25) })
    // 斷的地方往下塌
    p.vb = [0.1, -0.5, (Math.random() - 0.5) * 0.3]
    q.va = [-0.1, -0.5, (Math.random() - 0.5) * 0.3]
    this.happened.push({ kind: 'snap', at: mid, force: 1 })
  }
}
