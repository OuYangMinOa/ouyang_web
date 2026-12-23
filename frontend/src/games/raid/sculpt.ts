// 塑形：巨像身上的零件都是從這裡的幾個工具捏出來的（沒有外部的模型檔）。
//   - `turn`：拿一條剖面沿著外框繞一圈（盔甲板、指節、底座、圓環都是），剖面上一段一段可以是不同的質感
//   - `sweep`：拿一個截面沿著一條路徑拉過去（角）
//   - `sheet`：一張彎曲的面，每一點的位置由函式決定（臉、頭盔）
//   - `gem`：一顆切面的寶石
// 所有的稜角都有倒角，法線照面積加權：大的面是平的、只有倒角在轉彎，邊上才抓得到高光。
// 每個頂點除了位置和法線，還帶著材質要用的資料：
//   uv     照公尺算的貼圖座標        uv1    遮蔽貼圖的座標（一個面一格，`packCharts` 排）
//   aLook  質感、離兩邊的稜角各多遠（磨亮、磨白從稜角開始）、這一塊自己的亂數
//   aOrn   花紋圖上的位置、哪一種花紋
import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Matrix4, Vector3 } from 'three'
import type { Chart } from '../mecha/mechgeo'

/** 質感：深色的玄武岩、淺一點的石頭、老金、發光 */
export const LOOK = { basalt: 0, stone: 1, gold: 2, glow: 3 } as const
/** 花紋：前四種是一條一條左右接得起來的帶子，後面幾種是一整塊的圖（`ornament.ts` 照這個順序畫） */
export const ORN = { none: 0, ticks: 1, meander: 2, glyphs: 3, cloud: 4, stars: 5, beast: 6, face: 7, sigil: 8 } as const
/** 一條帶子的寬是高的幾倍；帶子上每一種花紋最短可以從哪裡接（整條的幾分之幾） */
const BAND = 16
const UNIT = [1, 1 / 4, 1 / 8, 1 / 32, 1 / 8]

export type P2 = readonly [number, number]
/** 剖面上的一點：從外框往裡縮 `d`、往前 `z`；`look`、`orn` 是從上一點到這一點的那一段面 */
export type Stop = { d: number; z: number; look?: number; orn?: number }
/**
 * 把中間補滿：`dome` 是中間鼓起來多高、`rings` 是分幾圈（要彎的話得切細一點）。
 * 花紋是一塊圖的話，`size` 是那塊圖多大（公尺，沒給就剛好放滿）；是帶子的話直的走在正中間，`size` 是帶子多寬
 */
export type Fill = { look: number; orn?: number; dome?: number; rings?: number; size?: number }
export type Turn = {
  /** 外框，從正面（+z）看是逆時針 */
  outline: P2[]
  /** 從背面外側走到正面內側 */
  stops: Stop[]
  front?: Fill
  back?: Fill
  /** 剖面首尾相接（圓環），不用補中間 */
  loop?: boolean
  /** 遮蔽貼圖上沿著外框的方向縮成幾倍（一整圈都差不多的東西不用占那麼大一格） */
  squash?: number
  /** 擺好之前再變形（彎成弧面） */
  warp?: (p: Vector3) => void
  at?: Matrix4
}

const FAR = 9
const p3 = new Vector3()
const ab = new Vector3()
const ac = new Vector3()

/** 位置：平移、三個方向的旋轉（弧度，先 z 再 x 再 y）、縮放 */
export function place(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1): Matrix4 {
  const m = new Matrix4().makeRotationY(ry)
  m.multiply(new Matrix4().makeRotationX(rx)).multiply(new Matrix4().makeRotationZ(rz))
  m.scale(p3.set(s, s, s))
  return m.setPosition(x, y, z)
}

/** 半徑 `r` 的圓（`n` 個點）；`turn` 是起點轉多少 */
export function round(r: number, n: number, turn = 0): P2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + turn
    return [Math.cos(a) * r, Math.sin(a) * r] as const
  })
}

/** 外框的每一段都切到 `max` 公尺以下（彎起來才會順） */
export function subdivide(outline: P2[], max: number): P2[] {
  const out: P2[] = []
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / max))
    for (let k = 0; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n])
  })
  return out
}

/** 左右對稱的外框：給右半邊（從下面中間走到上面中間），補上左半邊 */
export function mirrored(half: P2[]): P2[] {
  const left = half.filter(([x]) => x > 1e-6).map(([x, y]) => [-x, y] as const)
  return [...half, ...left.reverse()]
}

/** 把外框的尖角切掉（兩邊各切 `c` 公尺，太短的邊切少一點） */
export function chamfer(outline: P2[], c: number): P2[] {
  const n = outline.length
  const out: P2[] = []
  for (let i = 0; i < n; i++) {
    const p = outline[i]
    for (const q of [outline[(i + n - 1) % n], outline[(i + 1) % n]]) {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1])
      const k = Math.min(c, len * 0.36) / len
      out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k])
    }
  }
  return out
}

/** 剖面的每個轉角都倒角 `b` 公尺（頭尾不動）；倒角那一小段的質感跟著下一段 */
export function bevel(stops: Stop[], b: number, loop = false): Stop[] {
  const n = stops.length
  const out: Stop[] = []
  for (let i = 0; i < n; i++) {
    const s = stops[i]
    if (!loop && (i === 0 || i === n - 1)) {
      out.push(s)
      continue
    }
    const before = stops[(i + n - 1) % n]
    const after = stops[(i + 1) % n]
    const cut = (to: Stop) => {
      const len = Math.hypot(to.d - s.d, to.z - s.z)
      const k = Math.min(b, len * 0.42) / (len || 1)
      return { d: s.d + (to.d - s.d) * k, z: s.z + (to.z - s.z) * k }
    }
    // 金邊接石頭的轉角：倒角算金的，看起來是包上去的
    const look = s.look === LOOK.gold || after.look === LOOK.gold ? LOOK.gold : s.look
    out.push({ ...cut(before), look: s.look, orn: s.orn }, { ...cut(after), look })
  }
  return out
}

/** 每個點往裡縮一公尺要往哪裡走（尖角走得比較遠，最多兩倍半） */
function inward(outline: P2[]): P2[] {
  const n = outline.length
  return outline.map((p, i) => {
    const a = outline[(i + n - 1) % n]
    const b = outline[(i + 1) % n]
    const la = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1
    const ax = -(p[1] - a[1]) / la
    const ay = (p[0] - a[0]) / la
    const bx = -(b[1] - p[1]) / lb
    const by = (b[0] - p[0]) / lb
    const k = Math.min(2.5, 1 / Math.max(0.2, (1 + ax * bx + ay * by) / 2)) / 2
    return [(ax + bx) * k, (ay + by) * k] as const
  })
}

/** 從 `mark()` 到現在加的東西 */
export type Mark = { vert: number; own: number; shared: number }

/** 一根骨頭上的東西（座標是這根骨頭自己的） */
export class Clay {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly uv: number[] = []
  readonly look: number[] = []
  readonly orn: number[] = []
  /** 每個頂點在遮蔽貼圖的哪一格（0 是不烘：那一格留白）、格子裡的位置（公尺） */
  readonly chart: number[] = []
  readonly cell: number[] = []
  /** 三角形：自己有格子的、和別人共用格子的（複製出來的那些，烘的時候只拿來擋光） */
  readonly own: number[] = []
  readonly shared: number[] = []
  /** 這之後加的東西要不要烘遮蔽 */
  bake = true
  private readonly charts: Chart[]
  private seed = 1

  /** `charts` 是所有骨頭共用的（排在同一張遮蔽貼圖上） */
  constructor(charts: Chart[]) {
    this.charts = charts
    if (!charts.length) charts.push({ w: 0.8, h: 0.8, x: 0, y: 0, rot: false })
  }

  get count(): number {
    return this.pos.length / 3
  }

  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647
    return this.seed / 2147483647
  }

  private newChart(w: number, h: number): number {
    if (!this.bake) return 0
    this.charts.push({ w: Math.max(0.05, w), h: Math.max(0.05, h), x: 0, y: 0, rot: false })
    return this.charts.length - 1
  }

  private vert(x: number, y: number, z: number, u: number, v: number, look: number, e0: number, e1: number, seed: number, ou: number, ov: number, orn: number, chart: number, cu: number, cv: number): number {
    const i = this.count
    this.pos.push(x, y, z)
    this.nor.push(0, 0, 0)
    this.uv.push(u, v)
    this.look.push(look, e0, e1, seed)
    this.orn.push(ou, ov, orn)
    this.chart.push(chart)
    this.cell.push(cu, cv)
    return i
  }

  mark(): Mark {
    return { vert: this.count, own: this.own.length, shared: this.shared.length }
  }

  /** 變形、擺到定位、算法線（同一個位置的頂點照面積加權平均） */
  private finish(from: Mark, warp: ((p: Vector3) => void) | undefined, at: Matrix4 | undefined, hard = false) {
    const { pos, nor, own } = this
    for (let i = from.vert; i < this.count; i++) {
      p3.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])
      warp?.(p3)
      if (at) p3.applyMatrix4(at)
      pos[i * 3] = p3.x
      pos[i * 3 + 1] = p3.y
      pos[i * 3 + 2] = p3.z
    }
    if (at && at.determinant() < 0) this.flip(own, from.own)
    // 同一個位置（差不到半公釐）的頂點算同一點：三個座標塞進一個整數當鍵（正負 32 公尺，剛好放得進 double）
    const count = this.count - from.vert
    const same = new Int32Array(count)
    if (hard) for (let i = 0; i < count; i++) same[i] = i
    else {
      const seen = new Map<number, number>()
      for (let i = 0; i < count; i++) {
        const v = (from.vert + i) * 3
        const key = ((Math.round(pos[v] * 2000) + 65536) * 131072 + Math.round(pos[v + 1] * 2000) + 65536) * 131072 + Math.round(pos[v + 2] * 2000) + 65536
        const first = seen.get(key)
        if (first === undefined) seen.set(key, i)
        same[i] = first ?? i
      }
    }
    const sums = new Float64Array(count * 3)
    for (let t = from.own; t < own.length; t += 3) {
      const a = own[t]
      const b = own[t + 1]
      const c = own[t + 2]
      ab.set(pos[b * 3] - pos[a * 3], pos[b * 3 + 1] - pos[a * 3 + 1], pos[b * 3 + 2] - pos[a * 3 + 2])
      ac.set(pos[c * 3] - pos[a * 3], pos[c * 3 + 1] - pos[a * 3 + 1], pos[c * 3 + 2] - pos[a * 3 + 2])
      ab.cross(ac)
      for (let k = 0; k < 3; k++) {
        const s = same[own[t + k] - from.vert] * 3
        sums[s] += ab.x
        sums[s + 1] += ab.y
        sums[s + 2] += ab.z
      }
    }
    for (let i = 0; i < count; i++) {
      const s = same[i] * 3
      p3.set(sums[s], sums[s + 1], sums[s + 2]).normalize()
      const v = (from.vert + i) * 3
      nor[v] = p3.x
      nor[v + 1] = p3.y
      nor[v + 2] = p3.z
    }
  }

  private flip(index: number[], from: number) {
    for (let t = from; t < index.length; t += 3) {
      const b = index[t + 1]
      index[t + 1] = index[t + 2]
      index[t + 2] = b
    }
  }

  /** 拿剖面沿著外框繞一圈 */
  turn(spec: Turn): this {
    const from = this.mark()
    const { outline, stops, loop = false, squash = 1 } = spec
    const n = outline.length
    const move = inward(outline)
    const seed = this.rand()
    const at = (i: number, s: Stop): P2 => [outline[i % n][0] + move[i % n][0] * s.d, outline[i % n][1] + move[i % n][1] * s.d]
    // 沿著外框走了多遠
    const along = [0]
    for (let i = 0; i < n; i++) along.push(along[i] + Math.hypot(outline[(i + 1) % n][0] - outline[i][0], outline[(i + 1) % n][1] - outline[i][1]))
    const around = along[n]
    const list = loop ? [...stops, stops[0]] : stops
    let total = 0
    const widths = list.map((s, k) => (k ? Math.hypot(s.d - list[k - 1].d, s.z - list[k - 1].z) : 0))
    for (const w of widths) total += w
    const strip = this.newChart(around * squash, total)
    let done = 0
    for (let k = 1; k < list.length; k++) {
      const a = list[k - 1]
      const b = list[k]
      const w = widths[k]
      if (w < 1e-6) continue
      const look = b.look ?? LOOK.stone
      const orn = b.orn ?? ORN.none
      const unit = UNIT[orn] ?? 1
      const repeat = Math.max(unit, Math.round(around / (w * BAND) / unit) * unit) / around
      const row: number[] = []
      for (let i = 0; i <= n; i++) {
        const pa = at(i, a)
        const pb = at(i, b)
        const s = along[i]
        row.push(this.vert(pa[0], pa[1], a.z, s + seed * 7, done + seed * 3, look, 0, w, seed, s * repeat, 0, orn, strip, s * squash, done))
        this.vert(pb[0], pb[1], b.z, s + seed * 7, done + w + seed * 3, look, w, 0, seed, s * repeat, 1, orn, strip, s * squash, done + w)
      }
      for (let i = 0; i < n; i++) {
        const [p, q] = [row[i], row[i + 1]]
        this.own.push(p, q, q + 1, p, q + 1, p + 1)
      }
      done += w
    }
    if (!loop) {
      if (spec.front) this.fill(outline.map((_, i) => at(i, stops[stops.length - 1])), stops[stops.length - 1].z, spec.front, 1, seed)
      if (spec.back) this.fill(outline.map((_, i) => at(i, stops[0])), stops[0].z, spec.back, -1, seed)
    }
    this.finish(from, spec.warp, spec.at)
    return this
  }

  private fill(ring: P2[], z: number, f: Fill, side: 1 | -1, seed: number) {
    const n = ring.length
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    let cx = 0
    let cy = 0
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
      cx += x / n
      cy += y / n
    }
    let deep = Infinity
    for (let i = 0; i < n; i++) {
      const [a, b] = [ring[i], ring[(i + 1) % n]]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len > 1e-6) deep = Math.min(deep, Math.abs((b[0] - a[0]) * (a[1] - cy) - (a[0] - cx) * (b[1] - a[1])) / len)
    }
    const chart = this.newChart(x1 - x0, y1 - y0)
    const orn = f.orn ?? ORN.none
    const band = orn >= 1 && orn < UNIT.length
    const size = f.size ?? (band ? Math.min(x1 - x0, y1 - y0) : Math.max(x1 - x0, y1 - y0))
    const ornAt = (x: number, y: number): P2 => (band ? [(y1 - y) / (size * BAND), (x - (x0 + x1) / 2) / size + 0.5] : [(x - (x0 + x1) / 2) / size + 0.5, (y - (y0 + y1) / 2) / size + 0.5])
    const rings = f.rings ?? 1
    const rows: number[][] = []
    for (let r = 0; r <= rings; r++) {
      const t = r / rings
      const row: number[] = []
      for (let i = 0; i < (r === rings ? 1 : n); i++) {
        const x = ring[i][0] + (cx - ring[i][0]) * t
        const y = ring[i][1] + (cy - ring[i][1]) * t
        const up = (f.dome ?? 0) * (1 - (1 - t) ** 2)
        const [ou, ov] = ornAt(x, y)
        row.push(this.vert(x, y, z + side * up, x + seed * 7, y + seed * 3, f.look, deep * t, FAR, seed, ou, ov, orn, chart, x - x0, y - y0))
      }
      rows.push(row)
    }
    const add = (a: number, b: number, c: number) => (side > 0 ? this.own.push(a, b, c) : this.own.push(a, c, b))
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        if (r === rings - 1) add(rows[r][i], rows[r][j], rows[rings][0])
        else {
          add(rows[r][i], rows[r][j], rows[r + 1][j])
          add(rows[r][i], rows[r + 1][j], rows[r + 1][i])
        }
      }
    }
  }

  /** 截面 `section` 沿著路徑拉過去；`grow(t)` 是走到 t（0～1）時多粗，`look(t)` 是那裡的質感 */
  sweep(path: Vector3[], section: P2[], steps: number, grow: (t: number) => number, look: (t: number) => number, at?: Matrix4): this {
    const from = this.mark()
    const curve = new CatmullRomCurve3(path)
    const frames = curve.computeFrenetFrames(steps, false)
    const n = section.length
    const seed = this.rand()
    let around = 0
    for (let i = 0; i < n; i++) around += Math.hypot(section[(i + 1) % n][0] - section[i][0], section[(i + 1) % n][1] - section[i][1])
    const length = curve.getLength()
    const chart = this.newChart(around, length)
    const ring = (k: number, l: number) => {
      const t = k / steps
      const c = curve.getPointAt(t)
      const g = grow(t)
      const row: number[] = []
      let s = 0
      for (let i = 0; i <= n; i++) {
        const [x, y] = section[i % n]
        p3.copy(c).addScaledVector(frames.normals[k], x * g).addScaledVector(frames.binormals[k], y * g)
        row.push(this.vert(p3.x, p3.y, p3.z, s * g + seed * 7, t * length, l, 0.2, 0.2, seed, 0, 0, 0, chart, s, t * length))
        s += Math.hypot(section[(i + 1) % n][0] - x, section[(i + 1) % n][1] - y)
      }
      return row
    }
    for (let k = 0; k < steps; k++) {
      const l = look((k + 0.5) / steps)
      const a = ring(k, l)
      const b = ring(k + 1, l)
      for (let i = 0; i < n; i++) this.own.push(a[i], a[i + 1], b[i + 1], a[i], b[i + 1], b[i])
    }
    this.finish(from, undefined, at)
    return this
  }

  /**
   * 一張彎曲的面，切成 nu × nv 格：`fn(u, v)` 給每一點的位置（u、v 是 0～1，正面是 u 往右、v 往上看過去的那一面）。
   * `w`、`h` 是攤平後大約多大（公尺）；`wrap` 是左右兩邊接在一起
   */
  sheet(nu: number, nv: number, fn: (u: number, v: number, out: Vector3) => void, o: { look: number; w: number; h: number; orn?: number; wrap?: boolean; at?: Matrix4 }): this {
    const from = this.mark()
    const seed = this.rand()
    const chart = this.newChart(o.w, o.h)
    const p = new Vector3()
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = i / nu
        const v = j / nv
        fn(u, v, p)
        const eu = o.wrap ? FAR : Math.min(u, 1 - u) * o.w
        this.vert(p.x, p.y, p.z, u * o.w + seed * 7, v * o.h + seed * 3, o.look, eu, Math.min(v, 1 - v) * o.h, seed, u, v, o.orn ?? ORN.none, chart, u * o.w, v * o.h)
      }
    }
    const at = (i: number, j: number) => from.vert + j * (nu + 1) + i
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) this.own.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1))
    this.finish(from, undefined, o.at)
    return this
  }

  /** 一顆寶石：`sides` 邊的雙尖錐，切面是硬的 */
  gem(rx: number, ry: number, rz: number, sides: number, look: number, at?: Matrix4): this {
    const from = this.mark()
    const bake = this.bake
    this.bake = false
    const seed = this.rand()
    const point = (i: number) => {
      const a = (i / sides) * Math.PI * 2 + Math.PI / sides
      return [Math.cos(a) * rx, 0, Math.sin(a) * rz] as const
    }
    for (let i = 0; i < sides; i++) {
      for (const up of [1, -1]) {
        const tri = up > 0 ? [point(i + 1), point(i), [0, ry, 0] as const] : [point(i), point(i + 1), [0, -ry, 0] as const]
        // 每個切面自己的亂數：一明一暗才像寶石；法線也不和隔壁平均
        const own = (seed + (i * 2 + (up > 0 ? 0 : 1)) * 0.381966) % 1
        const [a, b, c] = tri.map(([x, y, z]) => this.vert(x, y, z, x, y, look, 0.3, 0.3, own, 0, 0, 0, 0, 0, 0))
        this.own.push(a, b, c)
      }
    }
    this.finish(from, undefined, at, true)
    this.bake = bake
    return this
  }

  /** 把 `from` 到 `to`（沒給就是到現在）加的東西照 `at` 再擺一份：遮蔽共用原本那一份的 */
  copy(from: Mark, at: Matrix4, to: Mark = this.mark()): this {
    const base = this.count - from.vert
    const seed = this.rand()
    const rot = new Matrix4().extractRotation(at)
    const mirror = at.determinant() < 0
    for (let i = from.vert; i < to.vert; i++) {
      p3.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyMatrix4(at)
      const x = p3.x
      const y = p3.y
      const z = p3.z
      p3.set(this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2])
      if (mirror) p3.transformDirection(at)
      else p3.applyMatrix4(rot)
      this.vert(x, y, z, this.uv[i * 2] + seed * 11, this.uv[i * 2 + 1] + seed * 5, this.look[i * 4], this.look[i * 4 + 1], this.look[i * 4 + 2], seed, this.orn[i * 3], this.orn[i * 3 + 1], this.orn[i * 3 + 2], this.chart[i], this.cell[i * 2], this.cell[i * 2 + 1])
      const k = this.count - 1
      this.nor[k * 3] = p3.x
      this.nor[k * 3 + 1] = p3.y
      this.nor[k * 3 + 2] = p3.z
    }
    const put = (list: number[], a: number, b: number) => {
      for (let t = a; t < b; t += 3) {
        const [p, q, r] = [list[t] + base, list[t + 1] + base, list[t + 2] + base]
        this.shared.push(p, mirror ? r : q, mirror ? q : r)
      }
    }
    put(this.own, from.own, to.own)
    put(this.shared, from.shared, to.shared)
    return this
  }

  /** 整根骨頭的左右鏡射（另一隻手）：格子共用 */
  reflect(): Clay {
    const out = new Clay(this.charts)
    const at = new Matrix4().makeScale(-1, 1, 1)
    out.absorb(this)
    const end = out.mark()
    out.copy({ vert: 0, own: 0, shared: 0 }, at, end)
    // 只留鏡射的那一份
    return out.drop(end)
  }

  private absorb(o: Clay) {
    for (const k of ['pos', 'nor', 'uv', 'look', 'orn', 'chart', 'cell', 'own', 'shared'] as const) for (const v of o[k]) this[k].push(v)
  }

  private drop(to: Mark): this {
    this.pos.splice(0, to.vert * 3)
    this.nor.splice(0, to.vert * 3)
    this.uv.splice(0, to.vert * 2)
    this.look.splice(0, to.vert * 4)
    this.orn.splice(0, to.vert * 3)
    this.chart.splice(0, to.vert)
    this.cell.splice(0, to.vert * 2)
    this.own.length = 0
    this.shared.splice(0, to.shared)
    for (let i = 0; i < this.shared.length; i++) this.shared[i] -= to.vert
    return this
  }

  /** 遮蔽貼圖的座標（排好格子之後才有）；不烘的都指到留白的那一格 */
  uv1(size: number, density: number): Float32Array {
    const out = new Float32Array(this.count * 2)
    for (let i = 0; i < this.count; i++) {
      const k = this.chart[i]
      const c = this.charts[k]
      const cu = (k ? this.cell[i * 2] : c.w / 2) * density
      const cv = (k ? this.cell[i * 2 + 1] : c.h / 2) * density
      out[i * 2] = (c.x + (c.rot ? cv : cu)) / size
      out[i * 2 + 1] = (c.y + (c.rot ? cu : cv)) / size
    }
    return out
  }

  /** 烘遮蔽用的幾何：自己有格子的那一份、只擋光的那一份（沒有就是 null） */
  bakeGeometry(uv1: Float32Array): { own: BufferGeometry | null; shared: BufferGeometry | null } {
    const position = new BufferAttribute(new Float32Array(this.pos), 3)
    const normal = new BufferAttribute(new Float32Array(this.nor), 3)
    const at = new BufferAttribute(uv1, 2)
    const make = (index: number[]) => {
      if (!index.length) return null
      const g = new BufferGeometry()
      g.setAttribute('position', position)
      g.setAttribute('normal', normal)
      g.setAttribute('uv1', at)
      g.setIndex(index)
      return g
    }
    // 不烘的也拿來擋光
    const own: number[] = []
    const block = [...this.shared]
    for (let t = 0; t < this.own.length; t += 3) (this.chart[this.own[t]] ? own : block).push(this.own[t], this.own[t + 1], this.own[t + 2])
    return { own: make(own), shared: make(block) }
  }
}

/** 所有骨頭上的東西合成一個網格（每個頂點只跟一根骨頭）。第 i 根骨頭上放 `parts[i]`；同一塊可以給好幾根骨頭用，紋理會錯開 */
export function assemble(parts: Clay[], size: number, density: number): BufferGeometry {
  const uv1 = new Map(parts.map((p) => [p, p.uv1(size, density)] as const))
  const total = parts.reduce((n, p) => n + p.count, 0)
  const pos = new Float32Array(total * 3)
  const nor = new Float32Array(total * 3)
  const uv = new Float32Array(total * 2)
  const at1 = new Float32Array(total * 2)
  const look = new Float32Array(total * 4)
  const orn = new Float32Array(total * 3)
  const bone = new Uint16Array(total * 4)
  const weight = new Uint8Array(total * 4)
  const index = new Uint32Array(parts.reduce((n, p) => n + p.own.length + p.shared.length, 0))
  let v = 0
  let t = 0
  parts.forEach((p, b) => {
    pos.set(p.pos, v * 3)
    nor.set(p.nor, v * 3)
    uv.set(p.uv, v * 2)
    at1.set(uv1.get(p)!, v * 2)
    look.set(p.look, v * 4)
    const first = parts.indexOf(p)
    orn.set(p.orn, v * 3)
    for (let i = 0; i < p.count; i++) {
      if (b > first) {
        const shift = b * 0.381966
        look[(v + i) * 4 + 3] = (look[(v + i) * 4 + 3] + shift) % 1
        uv[(v + i) * 2] += shift * 9
        uv[(v + i) * 2 + 1] += shift * 5
      }
      bone[(v + i) * 4] = b
      weight[(v + i) * 4] = 255
    }
    for (const list of [p.own, p.shared]) for (const i of list) index[t++] = i + v
    v += p.count
  })
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('normal', new BufferAttribute(nor, 3))
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  g.setAttribute('uv1', new BufferAttribute(at1, 2))
  g.setAttribute('aLook', new BufferAttribute(look, 4))
  g.setAttribute('aOrn', new BufferAttribute(orn, 3))
  g.setAttribute('skinIndex', new BufferAttribute(bone, 4))
  g.setAttribute('skinWeight', new BufferAttribute(weight, 4, true))
  g.setIndex(new BufferAttribute(index, 1))
  return g
}
