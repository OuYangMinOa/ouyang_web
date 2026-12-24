// 星君身上會飄的東西（從 `scripts/raid-twins/figure.py`、`shapes.py` 搬過來）：
//   - `Lines`：一把線，根跟著骨頭、後面一節一節拖著，會被風吹、被甩、碰到地板貼住
//   - 頭髮和星河：線的位置寫進一張小貼圖，網格在頂點著色器裡照著長出來，每一格不用重傳頂點
//   - 衣袖、披帛、披風、鎖鏈：頂點不多，直接在這裡算好（`Cloths`）
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  Matrix4,
  NearestFilter,
  RGBAFormat,
  Vector3,
} from 'three'
import type { Figure } from './figure'
import type { LineSpec, LockSpec, TwinModel } from './twinmodel'

const TAU = Math.PI * 2
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 一條線在貼圖上取幾點 */
export const COLUMNS = 32
/** 每條線在貼圖上佔三列：位置、旁邊的方向、往前的方向 */
const ROWS = 3

/** 一點掉到多低要停下來（地板、井緣）：回傳那裡的高度 */
export type Ground = (x: number, z: number) => number

export class Lines {
  readonly g: number
  readonly n: number
  /** 每一節的位置（場景的座標） */
  readonly p: Float32Array
  stiff: number
  fall: number
  readonly push = new Vector3()
  readonly bone: number
  private readonly v: Float32Array
  private readonly old: Float32Array
  private readonly want: Float32Array
  private readonly wind: number
  private readonly lag: number
  private readonly spec: LineSpec
  private fresh = true

  constructor(spec: LineSpec, fig: Figure) {
    this.spec = spec
    this.g = spec.roots.length
    this.n = spec.n
    this.stiff = spec.stiff
    this.fall = spec.fall
    this.wind = spec.wind
    this.lag = spec.lag
    this.bone = fig.id(spec.bone)
    const size = this.g * this.n * 3
    this.p = new Float32Array(size)
    this.v = new Float32Array(size)
    this.old = new Float32Array(size)
    this.want = new Float32Array(size)
  }

  /** 從頭來過（剛出現、瞬間移動） */
  reset() {
    this.fresh = true
  }

  step(dt: number, t: number, fig: Figure, ground: Ground) {
    const { g, n, want, spec, p } = this
    const m = fig.m[this.bone]
    const e = m.elements
    const k = fig.size
    const { x: px, y: py, z: pz } = this.push
    for (let i = 0; i < g; i++) {
      const phase = spec.phase[i]
      const a = phase[0]
      const b = phase[1]
      const c = phase[2]
      const rest = spec.rest[i]
      for (let j = 0; j < n - 1; j++) {
        const s = j / (n - 2)
        const o = (i * n + j) * 3
        const rx = rest[j * 3]
        const ry = rest[j * 3 + 1]
        const rz = rest[j * 3 + 2]
        const own = (this.stiff * (1 - s * 0.55)) / k
        const blow = this.wind * (0.3 + s)
        const shove = 0.2 + s
        let x = (e[0] * rx + e[4] * ry + e[8] * rz) * own + (Math.sin(t * 0.9 + a + s * 5) + 0.5 * Math.sin(t * 1.7 + b + s * 9)) * blow + px * shove
        let y = (e[1] * rx + e[5] * ry + e[9] * rz) * own - this.fall * (0.25 + s) + Math.sin(t * 0.7 + b + s * 4) * 0.8 * blow + py * shove
        let z = (e[2] * rx + e[6] * ry + e[10] * rz) * own + Math.cos(t * 0.8 + c + s * 5.5) * blow + pz * shove
        const l = (spec.step[i] * k) / Math.max(Math.sqrt(x * x + y * y + z * z), 1e-6)
        x *= l
        y *= l
        z *= l
        want[o] = x
        want[o + 1] = y
        want[o + 2] = z
      }
    }
    if (this.fresh) {
      this.fresh = false
      for (let i = 0; i < g; i++) {
        this.root(i, m)
        for (let j = 1; j < n; j++) {
          const o = (i * n + j) * 3
          for (let c = 0; c < 3; c++) p[o + c] = p[o - 3 + c] + want[o - 3 + c]
        }
      }
      this.v.fill(0)
      for (let i = 0; i < 40; i++) this.go(1 / 24, m, k, ground)
      this.v.fill(0)
      return
    }
    const parts = Math.max(1, Math.min(3, Math.round(dt * 60)))
    for (let i = 0; i < parts; i++) this.go(dt / parts, m, k, ground)
  }

  private root(i: number, m: Matrix4) {
    const [x, y, z] = this.spec.roots[i]
    const e = m.elements
    const o = i * this.n * 3
    this.p[o] = e[0] * x + e[4] * y + e[8] * z + e[12]
    this.p[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
    this.p[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
  }

  private go(dt: number, m: Matrix4, k: number, ground: Ground) {
    const { g, n, p, v, old, want } = this
    old.set(p)
    // 每一節往「想去的地方」靠：差越多拉越快，`lag` 越大越慢
    const ease = 1 - this.lag ** (dt * 60)
    const inv = 0.92 / Math.max(dt, 1e-3)
    for (let i = 0; i < g; i++) {
      this.root(i, m)
      const l = this.spec.step[i] * k
      for (let j = 1; j < n; j++) {
        const o = (i * n + j) * 3
        const x = p[o] + v[o] * dt * 0.9
        const y = p[o + 1] + v[o + 1] * dt * 0.9
        const z = p[o + 2] + v[o + 2] * dt * 0.9
        const dx = x + (p[o - 3] + want[o - 3] - x) * ease - p[o - 3]
        const dy = y + (p[o - 2] + want[o - 2] - y) * ease - p[o - 2]
        const dz = z + (p[o - 1] + want[o - 1] - z) * ease - p[o - 1]
        const f = l / Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), 1e-6)
        p[o] = p[o - 3] + dx * f
        p[o + 1] = p[o - 2] + dy * f
        p[o + 2] = p[o - 1] + dz * f
        const low = ground(p[o], p[o + 2])
        const hit = p[o + 1] < low
        if (hit) p[o + 1] = low
        for (let c = 0; c < 3; c++) {
          const s = (p[o + c] - old[o + c]) * inv
          v[o + c] = Math.min(40, Math.max(-40, s))
        }
        // 碰到地板：貼著、慢下來，不要被彈起來
        if (hit) {
          v[o] *= 0.6
          v[o + 1] = 0
          v[o + 2] *= 0.6
        }
      }
    }
  }
}

/** 一條線重新取 `n` 點（Catmull-Rom）：從 `src` 的第 `at` 個數字開始、`k` 點、每點隔 `gap` 個數字 */
function resample(src: Float32Array, at: number, k: number, gap: number, n: number, out: Float32Array, to: number, step = 3) {
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (k - 1)
    const j = Math.min(k - 2, Math.floor(t))
    const u = t - j
    // 前後四點各佔多少；頭尾少一點，照直線補出來
    let wa = 0.5 * (-u + 2 * u * u - u * u * u)
    let wb = 0.5 * (2 - 5 * u * u + 3 * u * u * u)
    let wc = 0.5 * (u + 4 * u * u - 3 * u * u * u)
    let wd = 0.5 * (-u * u + u * u * u)
    const b = at + j * gap
    const c = b + gap
    let a = b - gap
    let d = c + gap
    if (j === 0) {
      wb += 2 * wa
      wc -= wa
      wa = 0
      a = b
    }
    if (j === k - 2) {
      wc += 2 * wd
      wb -= wd
      wd = 0
      d = c
    }
    const o = to + i * step
    out[o] = src[a] * wa + src[b] * wb + src[c] * wc + src[d] * wd
    out[o + 1] = src[a + 1] * wa + src[b + 1] * wb + src[c + 1] * wc + src[d + 1] * wd
    out[o + 2] = src[a + 2] * wa + src[b + 2] * wb + src[c + 2] * wc + src[d + 2] * wd
  }
}

/**
 * 沿著一條線帶著走的座標系（不會突然翻面）：往前的方向寫進 `tangent`、旁邊的寫進 `side`，從第 `ta`、`sa` 個數字開始。
 * 每點隔 `step` 個數字；`up` 是第一點的上面。一格要算兩千多點，所以直接寫數字，不經過 `Vector3`
 */
function carry(p: Float32Array, at: number, n: number, tangent: Float32Array, ta: number, side: Float32Array, sa: number, up: Vector3, step = 3) {
  let sx = 0
  let sy = 0
  let sz = 0
  for (let i = 0; i < n; i++) {
    const a = at + Math.max(0, i - 1) * step
    const b = at + Math.min(n - 1, i + 1) * step
    let tx = p[b] - p[a]
    let ty = p[b + 1] - p[a + 1]
    let tz = p[b + 2] - p[a + 2]
    const l = Math.sqrt(tx * tx + ty * ty + tz * tz)
    if (l > 1e-6) {
      tx /= l
      ty /= l
      tz /= l
    } else {
      tx = tz = 0
      ty = 1
    }
    if (i === 0) {
      sx = up.y * tz - up.z * ty
      sy = up.z * tx - up.x * tz
      sz = up.x * ty - up.y * tx
      if (sx * sx + sy * sy + sz * sz < 1e-4) {
        // 線剛好跟 `up` 平行：隨便挑一邊（跟 (1, 0.1, 0) 外積）
        sx = 0.1 * tz
        sy = -tz
        sz = ty - 0.1 * tx
      }
    } else {
      const d = sx * tx + sy * ty + sz * tz
      sx -= tx * d
      sy -= ty * d
      sz -= tz * d
    }
    const s = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1)
    sx *= s
    sy *= s
    sz *= s
    const o = i * step
    tangent[ta + o] = tx
    tangent[ta + o + 1] = ty
    tangent[ta + o + 2] = tz
    side[sa + o] = sx
    side[sa + o + 1] = sy
    side[sa + o + 2] = sz
  }
}

/** 線的位置和座標系寫進一張貼圖；`river` 多留一條給星河的中心線 */
export class Weave {
  readonly texture: DataTexture
  /** 每一把線在貼圖上從第幾條開始；沒有頭髮要用的不寫，是 -1 */
  readonly first: number[]
  readonly river: number
  private readonly data: Float32Array
  private readonly sets: Lines[]
  private readonly up = new Vector3(0, 1, 0)

  constructor(sets: Lines[], locks: LockSpec[]) {
    this.sets = sets
    let count = 0
    this.first = sets.map((s, i) => {
      if (!locks.some((l) => l.strings === i)) return -1
      count += s.g
      return count - s.g
    })
    this.river = count
    const height = (count + 1) * ROWS
    this.data = new Float32Array(COLUMNS * height * 4)
    this.texture = new DataTexture(this.data, COLUMNS, height, RGBAFormat, FloatType)
    this.texture.minFilter = this.texture.magFilter = NearestFilter
    this.texture.generateMipmaps = false
    this.texture.needsUpdate = true
  }

  /** `path` 是星河的中心線（每點三個數字，`COLUMNS` 點） */
  write(path: Float32Array) {
    const wide = COLUMNS * 4
    this.sets.forEach((s, i) => {
      if (this.first[i] < 0) return
      for (let g = 0; g < s.g; g++) {
        const row = (this.first[i] + g) * ROWS * wide
        resample(s.p, g * s.n * 3, s.n, 3, COLUMNS, this.data, row, 4)
        this.frame(row, wide)
      }
    })
    const row = this.river * ROWS * wide
    for (let i = 0; i < COLUMNS; i++) for (let c = 0; c < 3; c++) this.data[row + i * 4 + c] = path[i * 3 + c]
    this.frame(row, wide)
    this.texture.needsUpdate = true
  }

  private frame(row: number, wide: number) {
    carry(this.data, row, COLUMNS, this.data, row + wide * 2, this.data, row + wide, this.up, 4)
  }

  dispose() {
    this.texture.dispose()
  }
}

/** 一把一把的頭髮：每一束要的數字寫進貼圖，頂點上只有「第幾束、多長的地方、第幾個角」 */
export function lockGeometry(locks: LockSpec[], first: number[], rings: number, sides: number): { geometry: BufferGeometry; texture: DataTexture } {
  const rows = locks.flatMap((set) => set.rows.map((row) => ({ set, row })))
  const data = new Float32Array(rows.length * 16)
  rows.forEach(({ set, row }, i) => {
    const [a, b, k, ox, oy, long, rad, tw, ph, tone] = row
    const base = first[set.strings]
    // 流蘇整束都是尾巴的顏色
    data.set([base + a, base + b, k, tone, ox, oy, long, rad, tw, ph, set.flat, set.taper, set.wave, set.tassel ? 0.62 : 0, set.tassel ? 0.38 : 1, 0], i * 16)
  })
  const texture = new DataTexture(data, 4, rows.length, RGBAFormat, FloatType)
  texture.minFilter = texture.magFilter = NearestFilter
  texture.needsUpdate = true
  const at = new Float32Array(rows.length * rings * sides * 3)
  const index = new Uint32Array(rows.length * (rings - 1) * sides * 6)
  let o = 0
  let f = 0
  for (let i = 0; i < rows.length; i++) {
    const from = i * rings * sides
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < sides; s++) {
        at[o++] = i
        at[o++] = r / (rings - 1)
        at[o++] = (s / sides) * TAU
        if (r === rings - 1) continue
        const a = from + r * sides + s
        const b = from + r * sides + ((s + 1) % sides)
        index.set([a, b, a + sides, b, b + sides, a + sides], f)
        f += 6
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(at, 3))
  // 法線在著色器裡算，但是沒有這一欄的話 three 會當成平面的
  geometry.setAttribute('normal', new BufferAttribute(new Int8Array(at.length), 3, true))
  geometry.setIndex(new BufferAttribute(index, 1))
  return { geometry, texture }
}

/** 星河：一條管子（x 是 0～1 沿著長度、y 是角度、z 是 -1）和幾條繞著它的光帶（z 是第幾條，y 是 -0.5～0.5） */
export function riverGeometry(sides: number, ribbons: number): { core: BufferGeometry; veil: BufferGeometry } {
  const grid = (sheets: number, cols: number, y: (c: number) => number, z: (s: number) => number) => {
    const at: number[] = []
    const index: number[] = []
    for (let s = 0; s < sheets; s++) {
      const from = s * COLUMNS * (cols + 1)
      for (let r = 0; r < COLUMNS; r++) {
        for (let c = 0; c <= cols; c++) {
          at.push(r / (COLUMNS - 1), y(c / cols), z(s))
          if (r === COLUMNS - 1 || c === cols) continue
          const a = from + r * (cols + 1) + c
          index.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1)
        }
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
    g.setIndex(index)
    return g
  }
  return { core: grid(1, sides, (c) => c * TAU, () => -1), veil: grid(ribbons, 6, (c) => c - 0.5, (s) => s) }
}

type Patch = { from: number; rows: number; cols: number; closed: boolean; fill: (out: Float32Array, at: number, t: number) => void }

/** 衣袖、披帛、披風、鎖鏈：一個網格，每一格重算位置和法線 */
export class Cloths {
  readonly geometry = new BufferGeometry()
  private readonly position: BufferAttribute
  private readonly normal: BufferAttribute
  private readonly patches: Patch[] = []
  private readonly fig: Figure
  private readonly chain: ((t: number) => void) | null = null
  private readonly v1 = new Vector3()
  private readonly v2 = new Vector3()
  private readonly v3 = new Vector3()
  private readonly v4 = new Vector3()

  /** `fine` 是切得細不細；`ART`、`NIGHT`、`METAL` 是 `twinmat.ts` 的材質編號 */
  constructor(model: TwinModel, fig: Figure, lines: Lines[], fine: boolean, kinds: { art: number; night: number; metal: number }) {
    this.fig = fig
    const { head, link } = model
    const uv: number[] = []
    const look: number[] = []
    const index: number[] = []
    let count = 0
    const add = (rows: number, cols: number, closed: boolean, at: (u: number, v: number) => [number, number], mark: number[], fill: Patch['fill']) => {
      const from = count
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          uv.push(...at(c / (closed ? cols : cols - 1), r / (rows - 1)))
          look.push(...mark)
          if (r === rows - 1 || (!closed && c === cols - 1)) continue
          const a = from + r * cols + c
          const b = from + r * cols + ((c + 1) % cols)
          index.push(a, a + cols, b, b, a + cols, b + cols)
        }
      }
      count += rows * cols
      this.patches.push({ from, rows, cols, closed, fill })
    }
    const inside = (box: number[], u: number, v: number): [number, number] => [box[0] + u * box[2], box[1] + v * box[3]]
    for (const s of head.sleeves) {
      const set = lines[s.strings]
      const rows = fine ? 15 : 9
      const cols = 7 + 2 * set.n - 3
      add(rows, cols, true, (u, v) => inside(s.box, v, 1 - Math.abs(u - 0.5) * 2), [kinds.art, 107, 0, 5], this.sleeve(set, fig.id(s.bone), new Vector3(...s.a), new Vector3(...s.b), s.r, rows, cols))
    }
    for (const s of head.veils) {
      const set = lines[s.strings]
      if (s.wide && s.box) {
        const box = s.box
        const rows = fine ? 44 : 28
        for (let g = 0; g < set.g; g++) add(rows, 5, false, (u, v) => inside(box, u, v), [kinds.art, 102, 0, 0], this.band(set, g, rows, s.wide, new Vector3(...(s.normal ?? [0, 1, 0]))))
      } else add(fine ? 30 : 18, fine ? 26 : 16, false, (u, v) => [u, v], [kinds.night, 97, 0, 0], this.cape(set, fine ? 30 : 18, fine ? 26 : 16, s.ruffle))
    }
    const grid = count
    const spec = head.chains[0]
    if (spec && link) {
      const one = link.getAttribute('position')
      const order = link.getIndex()!
      for (let i = 0; i < spec.count; i++) {
        for (let k = 0; k < order.count; k++) index.push(count + order.getX(k))
        for (let k = 0; k < one.count; k++) {
          uv.push(0, 0)
          look.push(kinds.metal, 56, 0, 0)
        }
        count += one.count
      }
    }
    this.position = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
    this.normal = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
    if (spec && link) this.chain = this.links(lines[spec.strings], spec.count, link, grid)
    const tint = new Uint8Array(count * 4).fill(255)
    for (let i = grid * 4; i < tint.length; i += 4) tint.set([230, 238, 250, 255], i)
    const g = this.geometry
    g.setAttribute('position', this.position)
    g.setAttribute('normal', this.normal)
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
    g.setAttribute('tint', new BufferAttribute(tint, 4, true))
    g.setAttribute('look', new BufferAttribute(new Uint8Array(look), 4))
    g.setIndex(index)
  }

  /** 廣袖：上半圈包著手臂，兩片布往下在底邊收起來；底邊照重力擺 */
  private sleeve(set: Lines, bone: number, a0: Vector3, b0: Vector3, r: number[], rows: number, cols: number): Patch['fill'] {
    const L = set.g
    const K = set.n
    const ring = new Float32Array(L * cols * 3)
    const { v1: d, v2: low, v3: nrm, v4: c } = this
    return (out, at, t) => {
      const m = this.fig.m[bone]
      const k = this.fig.size
      d.copy(b0).applyMatrix4(m).sub(c.copy(a0).applyMatrix4(m)).normalize()
      for (let i = 0; i < L; i++) {
        const o = i * K * 3
        const p = set.p
        const e = o + (K - 1) * 3
        low.set(p[e] - p[o], p[e + 1] - p[o + 1] - 1e-3, p[e + 2] - p[o + 2]).normalize()
        low.addScaledVector(d, -low.dot(d)).normalize()
        nrm.crossVectors(d, low)
        let q = i * cols * 3
        const put = (x: number, y: number, z: number, side: number, down: number) => {
          ring[q++] = x + nrm.x * side + low.x * down
          ring[q++] = y + nrm.y * side + low.y * down
          ring[q++] = z + nrm.z * side + low.z * down
        }
        const R = r[i] * k
        const arc = (j: number) => {
          const g = -Math.PI / 2 + (j / 6) * Math.PI
          put(p[o], p[o + 1], p[o + 2], Math.sin(g) * R, -Math.cos(g) * R)
        }
        const edge = (j: number, side: number) => {
          const v = j / (K - 1)
          const w = R * (1 - v ** 1.6) * (1 + 0.45 * Math.sin(v * Math.PI))
          const sway = Math.sin(v * 5 + t * 0.6 + i * 0.9) * 0.018 * k * v
          put(p[o + j * 3], p[o + j * 3 + 1], p[o + j * 3 + 2], sway + side * w, 0)
        }
        // 一圈：上半圈 → 右邊往下 → 底邊 → 左邊往上
        for (let j = 3; j < 7; j++) arc(j)
        for (let j = 1; j < K - 1; j++) edge(j, 1)
        edge(K - 1, 0)
        for (let j = K - 2; j > 0; j--) edge(j, -1)
        for (let j = 0; j < 3; j++) arc(j)
      }
      for (let j = 0; j < cols; j++) resample(ring, j * 3, L, cols * 3, rows, out, at + j * 3, cols * 3)
    }
  }

  /** 披帛：一條線往兩邊張開，自己會扭 */
  private band(set: Lines, g: number, rows: number, wide: number[], normal: Vector3): Patch['fill'] {
    const c = new Float32Array(rows * 3)
    const tn = new Float32Array(rows * 3)
    const sd = new Float32Array(rows * 3)
    const up = new Vector3()
    const { v1: t1, v2: s1, v3: top } = this
    return (out, at, t) => {
      resample(set.p, g * set.n * 3, set.n, 3, rows, c, 0)
      this.fig.way(set.bone, normal, up)
      carry(c, 0, rows, tn, 0, sd, 0, up)
      for (let i = 0; i < rows; i++) {
        const v = i / (rows - 1)
        const w = wide[Math.round(v * (wide.length - 1))] * this.fig.size
        t1.fromArray(tn, i * 3)
        s1.fromArray(sd, i * 3)
        top.crossVectors(t1, s1)
        const a = 0.9 * Math.sin(v * 5 - t * 0.8 + g * 2.1) * smooth(0.05, 0.6, v)
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        for (let j = 0; j < 5; j++) {
          const u = j / 4
          const e = (u - 0.5) * w
          const fold = Math.sin(u * TAU * 1.5 + 1) * 0.09 * w
          const x = e * ca - fold * sa
          const y = e * sa + fold * ca
          const o = at + (i * 5 + j) * 3
          out[o] = c[i * 3] + s1.x * x + top.x * y
          out[o + 1] = c[i * 3 + 1] + s1.y * x + top.y * y
          out[o + 2] = c[i * 3 + 2] + s1.z * x + top.z * y
        }
      }
    }
  }

  /** 披風：幾條並排的線之間拉一張面 */
  private cape(set: Lines, rows: number, cols: number, ruffle: number): Patch['fill'] {
    const c = new Float32Array(set.g * rows * 3)
    const { v1: a, v2: b } = this
    return (out, at, t) => {
      for (let g = 0; g < set.g; g++) resample(set.p, g * set.n * 3, set.n, 3, rows, c, g * rows * 3)
      for (let i = 0; i < rows; i++) resample(c, i * 3, set.g, rows * 3, cols, out, at + i * cols * 3)
      // 皺褶：沿著法線推一點
      const k = ruffle * this.fig.size
      for (let i = rows - 1; i > 0; i--) {
        const v = i / (rows - 1)
        for (let j = 0; j < cols; j++) {
          const o = at + (i * cols + j) * 3
          const l = at + (i * cols + Math.max(0, j - 1)) * 3
          const r = at + (i * cols + Math.min(cols - 1, j + 1)) * 3
          const up = o - cols * 3
          a.set(out[r] - out[l], out[r + 1] - out[l + 1], out[r + 2] - out[l + 2])
          b.set(out[o] - out[up], out[o + 1] - out[up + 1], out[o + 2] - out[up + 2])
          a.cross(b).normalize()
          const q = k * Math.sin((j / (cols - 1)) * TAU * 2.5 + v * 3 - t * 0.7) * smooth(0.1, 1, v)
          out[o] += a.x * q
          out[o + 1] += a.y * q
          out[o + 2] += a.z * q
        }
      }
    }
  }

  /** 鎖鏈：環一個扣一個 */
  private links(set: Lines, count: number, link: BufferGeometry, from: number): (t: number) => void {
    const at = link.getAttribute('position')
    const nr = link.getAttribute('normal')
    const c = new Float32Array(count * 3)
    const tn = new Float32Array(count * 3)
    const sd = new Float32Array(count * 3)
    const up = new Vector3(0, 1, 0)
    const { v1: t1, v2: s1, v3: top } = this
    return () => {
      const k = this.fig.size
      const p = this.position.array as Float32Array
      const n = this.normal.array as Float32Array
      resample(set.p, 0, set.n, 3, count, c, 0)
      carry(c, 0, count, tn, 0, sd, 0, up)
      for (let i = 0; i < count; i++) {
        t1.fromArray(tn, i * 3)
        s1.fromArray(sd, i * 3)
        top.crossVectors(t1, s1)
        if (i % 2) {
          const x = top.x
          const y = top.y
          const z = top.z
          top.copy(s1).negate()
          s1.set(x, y, z)
        }
        for (let j = 0; j < at.count; j++) {
          const o = (from + i * at.count + j) * 3
          const x = at.getX(j) * k
          const y = at.getY(j) * k
          const z = at.getZ(j) * k
          const a = nr.getX(j)
          const b = nr.getY(j)
          const d = nr.getZ(j)
          p[o] = c[i * 3] + s1.x * x + t1.x * y + top.x * z
          p[o + 1] = c[i * 3 + 1] + s1.y * x + t1.y * y + top.y * z
          p[o + 2] = c[i * 3 + 2] + s1.z * x + t1.z * y + top.z * z
          n[o] = s1.x * a + t1.x * b + top.x * d
          n[o + 1] = s1.y * a + t1.y * b + top.y * d
          n[o + 2] = s1.z * a + t1.z * b + top.z * d
        }
      }
    }
  }

  update(t: number) {
    const p = this.position.array as Float32Array
    const n = this.normal.array as Float32Array
    for (const patch of this.patches) {
      const { from, rows, cols, closed } = patch
      patch.fill(p, from * 3, t)
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const row = from + r * cols
          const l = (row + (closed ? (c + cols - 1) % cols : Math.max(0, c - 1))) * 3
          const i = (row + (closed ? (c + 1) % cols : Math.min(cols - 1, c + 1))) * 3
          const u = (from + Math.max(0, r - 1) * cols + c) * 3
          const d = (from + Math.min(rows - 1, r + 1) * cols + c) * 3
          const ax = p[i] - p[l]
          const ay = p[i + 1] - p[l + 1]
          const az = p[i + 2] - p[l + 2]
          const bx = p[d] - p[u]
          const by = p[d + 1] - p[u + 1]
          const bz = p[d + 2] - p[u + 2]
          const x = by * az - bz * ay
          const y = bz * ax - bx * az
          const z = bx * ay - by * ax
          const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
          const o = (row + c) * 3
          n[o] = x * s
          n[o + 1] = y * s
          n[o + 2] = z * s
        }
      }
    }
    this.chain?.(t)
    this.position.needsUpdate = true
    this.normal.needsUpdate = true
  }

  dispose() {
    this.geometry.dispose()
  }
}
