// 會飄的骨頭：頭髮、裙子、披風、緞帶、衣袖。每一節都想回到做模型時的角度，被風、重力和慣性拖著走，
// 撞到腿、身體就被推開。位置用「離角色腳底多遠」算（不含角色自己的移動），所以跑步、瞬移不會把頭髮甩斷，
// 往後飄的樣子改由「迎面的風」給，多飄、少飄調得準。
import { Quaternion, Vector3, type Bone, type Object3D } from 'three'
import type { PushSpec, SpringSpec } from './heroes'

// 一節在陣列裡的位置
const PX = 0 // 頭端（在爸爸的座標裡）
const RX = 3 // 沒有外力時的轉角（四個數）
const AX = 7 // 尾端的方向（自己的座標裡）
const LEN = 10
const STIFF = 11
const DRAG = 12
const GRAVITY = 13
const WIND = 14
const RADIUS = 15
const TX = 16 // 尾端現在的位置
const VX = 19
const QX = 22 // 現在的轉角（世界座標）
const HX = 26 // 頭端現在的位置
const COS = 29 // 最多偏離想指的方向多少（餘弦；-1 是不限制）
const SIZE = 30

/** 一格最長算多久、切成多細 */
const STEP = 1 / 60
const MOST = 3

export class Sway {
  private readonly bones: Bone[] = []
  private readonly anchors: Object3D[] = []
  /** 爸爸是第幾節；-1 是掛在身體的骨頭上 */
  private readonly up: Int16Array
  private readonly d: Float64Array
  private readonly mask: Uint16Array
  private readonly count: number
  private readonly pushes: { bone: Object3D; spec: PushSpec; mask: number; ax: number; ay: number; az: number; bx: number; by: number; bz: number; r: number }[]
  private readonly p = new Vector3()
  private readonly q = new Quaternion()
  private readonly s = new Vector3()
  private fresh = true

  /** `bones` 是整副骨架（跟模型檔同樣的順序）、`rest` 是每一根在原本的姿勢裡的位置和角度 */
  constructor(springs: SpringSpec[], pushes: PushSpec[], bones: Bone[], rest: { at: Vector3; turn: Quaternion }[]) {
    this.count = springs.reduce((n, s) => n + s.bones.length, 0)
    this.d = new Float64Array(this.count * SIZE)
    this.up = new Int16Array(this.count)
    this.mask = new Uint16Array(this.count)
    const kinds = [...new Set(springs.map((s) => s.kind))]
    let i = 0
    for (const spring of springs) {
      spring.bones.forEach((id, k) => {
        const bone = bones[id]
        const o = i * SIZE
        const d = this.d
        this.bones.push(bone)
        this.anchors.push(bone.parent as Object3D)
        this.up[i] = k === 0 ? -1 : i - 1
        this.mask[i] = 1 << kinds.indexOf(spring.kind)
        bone.position.toArray(d as unknown as number[], o + PX)
        bone.quaternion.toArray(d as unknown as number[], o + RX)
        const next = k + 1 < spring.bones.length ? rest[spring.bones[k + 1]].at : spring.tail
        const axis = next.clone().sub(rest[id].at)
        d[o + LEN] = Math.max(axis.length(), 1e-3)
        axis.normalize().applyQuaternion(this.q.copy(rest[id].turn).invert()).toArray(d as unknown as number[], o + AX)
        d[o + STIFF] = spring.stiff
        d[o + DRAG] = spring.drag
        d[o + GRAVITY] = spring.gravity
        d[o + WIND] = spring.wind
        d[o + RADIUS] = spring.radius
        d[o + COS] = spring.limit ? Math.cos((spring.limit * Math.PI) / 180) : -1
        i++
      })
    }
    this.pushes = pushes.map((spec) => ({
      bone: bones[spec.bone],
      spec,
      mask: kinds.reduce((m, kind, n) => (spec.kinds.split(' ').includes(kind) ? m | (1 << n) : m), 0),
      ax: 0,
      ay: 0,
      az: 0,
      bx: 0,
      by: 0,
      bz: 0,
      r: spec.r,
    }))
  }

  /** 馬上垂好（開局、換流派） */
  reset() {
    this.fresh = true
  }

  /**
   * 身體的骨頭都擺好、世界矩陣也更新過之後呼叫。`ox oy oz` 是角色腳底的位置、`wx wy wz` 是吹在身上的風（公尺／秒）、
   * `floor` 是地面比腳底高多少（跳起來時是負的）
   */
  update(dt: number, ox: number, oy: number, oz: number, wx: number, wy: number, wz: number, floor: number) {
    const d = this.d
    for (const c of this.pushes) {
      const a = this.p.copy(c.spec.a).applyMatrix4(c.bone.matrixWorld)
      c.ax = a.x - ox
      c.ay = a.y - oy
      c.az = a.z - oz
      const b = this.p.copy(c.spec.b).applyMatrix4(c.bone.matrixWorld)
      c.bx = b.x - ox
      c.by = b.y - oy
      c.bz = b.z - oz
    }
    // 掛在身體上的第一節：頭端和角度這一格不會變
    for (let i = 0; i < this.count; i++) {
      if (this.up[i] >= 0) continue
      const o = i * SIZE
      const m = this.anchors[i].matrixWorld
      m.decompose(this.p, this.q, this.s)
      const h = this.s.set(d[o + PX], d[o + PX + 1], d[o + PX + 2]).applyMatrix4(m)
      d[o + HX] = h.x - ox
      d[o + HX + 1] = h.y - oy
      d[o + HX + 2] = h.z - oz
      // 爸爸的角度先放在 QX，下面乘上自己的
      this.base(o, this.q.x, this.q.y, this.q.z, this.q.w)
    }
    // 定格時一格是 0 秒：速度要除以時間，不能真的用 0
    const time = Math.max(1e-3, Math.min(dt, STEP * MOST))
    const n = this.fresh ? 1 : Math.max(1, Math.min(MOST, Math.ceil(time / STEP - 0.01)))
    for (let k = 0; k < n; k++) this.step(time / n, wx, wy, wz, floor)
    this.fresh = false
    this.write()
  }

  private readonly anchorQ: number[] = []

  private base(o: number, x: number, y: number, z: number, w: number) {
    this.anchorQ[o] = x
    this.anchorQ[o + 1] = y
    this.anchorQ[o + 2] = z
    this.anchorQ[o + 3] = w
  }

  private step(h: number, wx: number, wy: number, wz: number, floor: number) {
    const { d, up, mask, pushes, anchorQ, fresh } = this
    for (let i = 0; i < this.count; i++) {
      const o = i * SIZE
      // 爸爸現在的角度
      let qx: number, qy: number, qz: number, qw: number
      if (up[i] < 0) {
        qx = anchorQ[o]
        qy = anchorQ[o + 1]
        qz = anchorQ[o + 2]
        qw = anchorQ[o + 3]
      } else {
        const u = up[i] * SIZE
        qx = d[u + QX]
        qy = d[u + QX + 1]
        qz = d[u + QX + 2]
        qw = d[u + QX + 3]
        // 頭端就是上一節的尾端
        d[o + HX] = d[u + TX]
        d[o + HX + 1] = d[u + TX + 1]
        d[o + HX + 2] = d[u + TX + 2]
      }
      // 沒有外力時的角度 = 爸爸 × 自己原本的
      const rx = d[o + RX]
      const ry = d[o + RX + 1]
      const rz = d[o + RX + 2]
      const rw = d[o + RX + 3]
      const bx = qw * rx + qx * rw + qy * rz - qz * ry
      const by = qw * ry - qx * rz + qy * rw + qz * rx
      const bz = qw * rz + qx * ry - qy * rx + qz * rw
      const bw = qw * rw - qx * rx - qy * ry - qz * rz
      // 想指的方向
      const ax = d[o + AX]
      const ay = d[o + AX + 1]
      const az = d[o + AX + 2]
      const ix = 2 * (by * az - bz * ay)
      const iy = 2 * (bz * ax - bx * az)
      const iz = 2 * (bx * ay - by * ax)
      const gx = ax + bw * ix + by * iz - bz * iy
      const gy = ay + bw * iy + bz * ix - bx * iz
      const gz = az + bw * iz + bx * iy - by * ix
      const len = d[o + LEN]
      const hx = d[o + HX]
      const hy = d[o + HX + 1]
      const hz = d[o + HX + 2]
      let x: number, y: number, z: number
      if (fresh) {
        x = hx + gx * len
        y = hy + gy * len
        z = hz + gz * len
      } else {
        const stiff = d[o + STIFF]
        const wind = d[o + WIND] * len
        const damp = Math.exp(-d[o + DRAG] * h)
        const x0 = d[o + TX]
        const y0 = d[o + TX + 1]
        const z0 = d[o + TX + 2]
        const vx = (d[o + VX] + (stiff * (hx + gx * len - x0) + wind * wx) * h) * damp
        const vy = (d[o + VX + 1] + (stiff * (hy + gy * len - y0) + wind * wy - d[o + GRAVITY] * len) * h) * damp
        const vz = (d[o + VX + 2] + (stiff * (hz + gz * len - z0) + wind * wz) * h) * damp
        x = x0 + vx * h
        y = y0 + vy * h
        z = z0 + vz * h
      }
      // 長度不變
      let ex = x - hx
      let ey = y - hy
      let ez = z - hz
      let k = len / Math.max(Math.sqrt(ex * ex + ey * ey + ez * ez), 1e-6)
      x = hx + ex * k
      y = hy + ey * k
      z = hz + ez * k
      const r = d[o + RADIUS]
      let moved = false
      for (let c = 0; c < pushes.length; c++) {
        const p = pushes[c]
        if (!(p.mask & mask[i])) continue
        const cx = p.bx - p.ax
        const cy = p.by - p.ay
        const cz = p.bz - p.az
        const along = (x - p.ax) * cx + (y - p.ay) * cy + (z - p.az) * cz
        const t = Math.min(1, Math.max(0, along / Math.max(cx * cx + cy * cy + cz * cz, 1e-9)))
        const sx = x - p.ax - cx * t
        const sy = y - p.ay - cy * t
        const sz = z - p.az - cz * t
        const need = p.r + r
        const dd = sx * sx + sy * sy + sz * sz
        if (dd >= need * need || dd < 1e-9) continue
        const f = need / Math.sqrt(dd) - 1
        x += sx * f
        y += sy * f
        z += sz * f
        moved = true
      }
      if (y < floor + r * 0.5) {
        y = floor + r * 0.5
        moved = true
      }
      if (moved) {
        ex = x - hx
        ey = y - hy
        ez = z - hz
        k = len / Math.max(Math.sqrt(ex * ex + ey * ey + ez * ez), 1e-6)
        x = hx + ex * k
        y = hy + ey * k
        z = hz + ez * k
      }
      // 掀得太高：拉回最大的角度，裙子才不會整片翻上來
      const cos = d[o + COS]
      const c = ((x - hx) * gx + (y - hy) * gy + (z - hz) * gz) / len
      if (c < cos) {
        ex = (x - hx) / len - gx * c
        ey = (y - hy) / len - gy * c
        ez = (z - hz) / len - gz * c
        k = Math.sqrt(1 - cos * cos) / Math.max(Math.sqrt(ex * ex + ey * ey + ez * ez), 1e-6)
        x = hx + (gx * cos + ex * k) * len
        y = hy + (gy * cos + ey * k) * len
        z = hz + (gz * cos + ez * k) * len
      }
      if (fresh) d[o + VX] = d[o + VX + 1] = d[o + VX + 2] = 0
      else {
        d[o + VX] = (x - d[o + TX]) / h
        d[o + VX + 1] = (y - d[o + TX + 1]) / h
        d[o + VX + 2] = (z - d[o + TX + 2]) / h
      }
      d[o + TX] = x
      d[o + TX + 1] = y
      d[o + TX + 2] = z
      // 從想指的方向轉到現在的方向
      const nx = (x - hx) / len
      const ny = (y - hy) / len
      const nz = (z - hz) / len
      let fx = gy * nz - gz * ny
      let fy = gz * nx - gx * nz
      let fz = gx * ny - gy * nx
      let fw = 1 + gx * nx + gy * ny + gz * nz
      const m = 1 / Math.max(Math.sqrt(fx * fx + fy * fy + fz * fz + fw * fw), 1e-6)
      fx *= m
      fy *= m
      fz *= m
      fw *= m
      d[o + QX] = fw * bx + fx * bw + fy * bz - fz * by
      d[o + QX + 1] = fw * by - fx * bz + fy * bw + fz * bx
      d[o + QX + 2] = fw * bz + fx * by - fy * bx + fz * bw
      d[o + QX + 3] = fw * bw - fx * bx - fy * by - fz * bz
    }
  }

  /** 算好的角度換回每一根骨頭自己的 */
  private write() {
    const { d, up, anchorQ } = this
    for (let i = 0; i < this.count; i++) {
      const o = i * SIZE
      const src = up[i] < 0 ? anchorQ : d
      const u = up[i] < 0 ? o : up[i] * SIZE + QX
      const px = -src[u]
      const py = -src[u + 1]
      const pz = -src[u + 2]
      const pw = src[u + 3]
      const x = d[o + QX]
      const y = d[o + QX + 1]
      const z = d[o + QX + 2]
      const w = d[o + QX + 3]
      this.bones[i].quaternion.set(pw * x + px * w + py * z - pz * y, pw * y - px * z + py * w + pz * x, pw * z + px * y - py * x + pz * w, pw * w - px * x - py * y - pz * z)
    }
  }
}
