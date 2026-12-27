// 油泡和濺起來的油滴。每顆泡泡都是鍋底上的一個小半球：從培根邊邊冒出來、漂開一點點、破掉。
import { NU, NV, rand, wall, type Kitchen, type Strip } from './cook'
import { SUN } from './looks'

/** 位置貼圖一列放幾顆 */
export const ROW = 128
/** 同時最多幾滴油在飛 */
export const DROPS = 48

/** 培根外圍一圈的點，和它旁邊往裡面的那一點 */
const EDGE = (() => {
  const list: [out: number, inner: number][] = []
  const at = (i: number, j: number) => j * NU + i
  for (let i = 0; i < NU; i++) list.push([at(i, 0), at(i, 1)], [at(i, NV - 1), at(i, NV - 2)])
  for (let j = 1; j < NV - 1; j++) list.push([at(0, j), at(1, j)], [at(NU - 1, j), at(NU - 2, j)])
  return list
})()

const FLAT = Math.hypot(SUN[0], SUN[2])
/** 鍋底這一點曬不曬得到太陽（鍋邊會擋住靠窗的那一側） */
function sunny(x: number, z: number): number {
  const lx = SUN[0] / FLAT
  const lz = SUN[2] / FLAT
  const d = x * lx + z * lz
  const reach = -d + Math.sqrt(Math.max(0, d * d - (x * x + z * z) + 0.132 ** 2))
  const high = (reach * SUN[1]) / FLAT
  return Math.max(0, Math.min(1, (high - 0.0465) / 0.004 + 0.5))
}

export class Foam {
  readonly count: number
  /** 一顆兩格：位置和半徑、透明度和曬不曬得到太陽和油的顏色 */
  readonly data: Float32Array
  readonly rows: number
  /** 油滴：位置和多亮、速度和大小 */
  readonly drops = new Float32Array(DROPS * 8)
  private x: Float32Array
  private z: Float32Array
  private vx: Float32Array
  private vz: Float32Array
  private age: Float32Array
  private life: Float32Array
  private size: Float32Array
  private next = 0
  private owed = 0
  private drop = 0

  constructor(most: number) {
    this.rows = Math.ceil(most / ROW)
    this.count = this.rows * ROW
    const n = this.count
    this.data = new Float32Array(n * 8)
    ;[this.x, this.z, this.vx, this.vz, this.age, this.life, this.size] = Array.from({ length: 7 }, () => new Float32Array(n)) as Float32Array[]
  }

  private born(x: number, z: number, size: number, life: number, vx = 0, vz = 0) {
    const i = this.next
    this.next = (i + 1) % this.count
    this.x[i] = x
    this.z[i] = z
    this.vx[i] = vx
    this.vz[i] = vz
    this.age[i] = 0
    this.life[i] = life
    this.size[i] = size
  }

  /** 一片在冒泡：水多的時候又大又急，快煎好的時候變成細細一圈白沫 */
  private fizz(s: Strip, hot: number, oil: number, dt: number) {
    const wild = 1 + 2.2 * s.shock
    let n = dt * hot ** 1.15 * wild * this.count * 0.95
    for (this.owed += n, n = Math.floor(this.owed), this.owed -= n; n > 0; n--) {
      const [k, inner] = EDGE[Math.floor(Math.random() * EDGE.length)]
      const wet = s.wet[k]
      // 翹起來、沒碰到油的地方不冒泡
      const y = s.p[k * 3 + 1]
      if (y > 0.0062 + 0.002 * oil || Math.random() > 0.16 + wet * 0.95) continue
      const ex = s.p[k * 3] - s.p[inner * 3]
      const ez = s.p[k * 3 + 2] - s.p[inner * 3 + 2]
      const l = Math.hypot(ex, ez) || 1
      const side = rand(-0.5, 0.5) * 0.0055
      const off = -0.0006 + 0.0036 * Math.random() ** 1.8 * (0.6 + 0.6 * oil) * (1 + s.shock)
      const x = s.p[k * 3] + (ex / l) * off - (ez / l) * side
      const z = s.p[k * 3 + 2] + (ez / l) * off + (ex / l) * side
      if (x * x + z * z > 0.107 ** 2) continue
      const big = (0.0005 + 0.0014 * Math.random() ** 2 + (Math.random() < 0.06 ? 0.0012 : 0)) * (0.66 + 0.5 * wet + 0.35 * s.shock)
      this.born(x, z, big, rand(0.1, 0.34) + (1 - wet) * rand(0.05, 0.4), (ex / l) * 0.004 * rand(0, 1), (ez / l) * 0.004 * rand(0, 1))
    }
    // 噴油
    this.drop += dt * hot * (wetOf(s) * 5 + s.shock * 26)
    while (this.drop > 1) {
      this.drop--
      const [k] = EDGE[Math.floor(Math.random() * EDGE.length)]
      this.spit(s.p[k * 3], s.p[k * 3 + 1] + 0.001, s.p[k * 3 + 2], 1)
    }
  }

  spit(x: number, y: number, z: number, force: number) {
    const { drops } = this
    let free = -1
    for (let i = 0; i < DROPS; i++) if (drops[i * 8 + 3] <= 0) free = i
    if (free < 0) return
    const a = rand(0, 7)
    const out = rand(0.05, 0.3) * force
    drops.set([x, y, z, rand(0.5, 1), Math.cos(a) * out, rand(0.35, 1.0) * force, Math.sin(a) * out, rand(0.7, 1.35)], free * 8)
  }

  step(kitchen: Kitchen, dt: number) {
    const { hot, oil } = kitchen
    if (hot > 0.04) for (const s of kitchen.strips) if (s.place === 'pan' && !s.turn && !s.lay) this.fizz(s, hot, oil, dt)
    const { data, x, z, vx, vz, age, life, size, count } = this
    for (let i = 0; i < count; i++) {
      const k = i * 8
      if (life[i] <= 0) {
        data[k + 3] = 0
        continue
      }
      age[i] += dt
      const t = age[i] / life[i]
      if (t >= 1) {
        life[i] = 0
        data[k + 3] = 0
        continue
      }
      x[i] += vx[i] * dt
      z[i] += vz[i] * dt
      // 冒出來很快，最後一下子脹大、破掉
      const grow = Math.min(1, t * 4) ** 0.6 * (1 + 0.16 * Math.max(0, t - 0.8) * 5)
      data[k] = x[i]
      data[k + 1] = wall(Math.hypot(x[i], z[i])) + 0.0004
      data[k + 2] = z[i]
      data[k + 3] = size[i] * grow
      data[k + 4] = Math.min(1, t * 8) * Math.min(1, (1 - t) * 7)
      data[k + 5] = sunny(x[i], z[i])
      data[k + 6] = 0.7 + 0.6 * ((i * 0.618) % 1)
    }
    const { drops } = this
    for (let i = 0; i < DROPS; i++) {
      const k = i * 8
      if (drops[k + 3] <= 0) continue
      drops[k + 5] -= 9.8 * dt
      for (let h = 0; h < 3; h++) drops[k + h] += drops[k + 4 + h] * dt
      if (drops[k + 1] < (Math.hypot(drops[k], drops[k + 2]) < 0.13 ? 0 : -0.05)) drops[k + 3] = 0
    }
  }
}

/** 整片平均還剩多少水 */
export function wetOf(s: Strip): number {
  let sum = 0
  for (let i = 0; i < s.wet.length; i += 7) sum += s.wet[i]
  return sum / (s.wet.length / 7)
}

/** 位置貼圖：第一列是位置、第二列是速度 */
export function dropRows(drops: Float32Array, to: Float32Array) {
  for (let i = 0; i < DROPS; i++)
    for (let h = 0; h < 4; h++) {
      to[i * 4 + h] = drops[i * 8 + h]
      to[(DROPS + i) * 4 + h] = drops[i * 8 + 4 + h]
    }
  return to
}

/** 泡泡的貼圖：偶數列是位置、奇數列是其他 */
export function foamRows(foam: Foam, to: Float32Array) {
  const { data, rows } = foam
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < ROW; c++) {
      const from = (r * ROW + c) * 8
      const a = (r * 2 * ROW + c) * 4
      const b = ((r * 2 + 1) * ROW + c) * 4
      for (let h = 0; h < 4; h++) {
        to[a + h] = data[from + h]
        to[b + h] = data[from + 4 + h]
      }
    }
  return to
}
