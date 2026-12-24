// 一尊星君的骨架：站位、轉身、手伸到哪裡、看哪裡（從 `scripts/raid-twins/figure.py` 搬過來，算圖和遊戲用同一套姿勢）。
// 模型照人的大小做（1.7 公尺高、面向 +z、左手邊是 +x），放進場景時整尊放大 `size` 倍；
// 每根骨頭的矩陣是「站好時的位置 → 現在的位置」，直接就是蒙皮要用的那一份，不用 three 的 `Bone` 再算一次。
import { Bone, Matrix3, Matrix4, Quaternion, Skeleton, Vector3 } from 'three'
import type { TwinHead } from './twinmodel'

export type Side = 'L' | 'R'
const SIGN = { L: 1, R: -1 } as const
const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)
const Z = new Vector3(0, 0, 1)
/** 站好時手肘朝後面（手臂彎起來的那個平面） */
const BACK = new Vector3(0, 0, -1)
const SPREAD = -0.13

/** 蒙皮直接用 `Figure` 算好的矩陣 */
class Frame extends Skeleton {
  private readonly from: Matrix4[]

  constructor(from: Matrix4[]) {
    super(
      from.map(() => new Bone()),
      from.map(() => new Matrix4()),
    )
    this.from = from
  }

  update() {
    const out = this.boneMatrices as Float32Array
    for (let i = 0; i < this.from.length; i++) this.from[i].toArray(out, i * 16)
    if (this.boneTexture) this.boneTexture.needsUpdate = true
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** 先往旁邊倒（roll）、再往前倒（pitch，正的是往前）、最後轉身（yaw） */
export function euler(out: Quaternion, yaw: number, pitch: number, roll: number): Quaternion {
  out.setFromAxisAngle(Y, yaw)
  out.multiply(Q1.setFromAxisAngle(X, pitch))
  return out.multiply(Q1.setFromAxisAngle(Z, roll))
}
const Q1 = new Quaternion()

/** 正交的座標系：`f` 是第一軸、`n` 盡量靠近第二軸；回傳從站好的樣子轉過去的角度 */
function aim(out: Matrix4, f: Vector3, n: Vector3): Matrix4 {
  A.copy(f).normalize()
  B.copy(n).addScaledVector(A, -n.dot(A)).normalize()
  C.crossVectors(A, B)
  return out.makeBasis(A, B, C)
}
const A = new Vector3()
const B = new Vector3()
const C = new Vector3()

export class Figure {
  /** 每根骨頭：站好時的位置 → 場景裡現在的位置 */
  readonly m: Matrix4[]
  readonly skeleton: Skeleton
  readonly heads: Vector3[]
  size = 12
  private readonly ids = new Map<string, number>()
  private readonly parents: number[]
  private readonly local: Matrix4[]
  /** 這一格有沒有轉過（沒有的話跟著爸爸就好） */
  private readonly moved: boolean[]
  private readonly root = new Matrix4()
  private readonly palm: Record<Side, Vector3>
  private readonly point: Record<Side, Vector3>
  private readonly curl: Record<Side, Vector3[]>
  /** 上臂、前臂多長（人的大小） */
  readonly upper: number
  readonly lower: number
  private readonly hips: number
  private readonly fingers: Record<Side, [number, number][]>
  private readonly q = new Quaternion()
  private readonly q2 = new Quaternion()
  private readonly q3 = new Quaternion()
  private readonly m1 = new Matrix4()
  private readonly m2 = new Matrix4()
  private readonly v = new Vector3()
  private readonly v2 = new Vector3()
  private readonly v3 = new Vector3()
  private readonly v4 = new Vector3()
  private readonly v5 = new Vector3()

  constructor(head: TwinHead) {
    head.bones.forEach(([name], i) => this.ids.set(name, i))
    this.parents = head.bones.map((b) => b[1])
    this.heads = head.bones.map((b) => new Vector3(b[2], b[3], b[4]))
    this.m = head.bones.map(() => new Matrix4())
    this.local = head.bones.map(() => new Matrix4())
    this.moved = head.bones.map(() => false)
    this.skeleton = new Frame(this.m)
    const v = (a: number[]) => new Vector3(a[0], a[1], a[2])
    this.palm = { L: v(head.hands.L.palm), R: v(head.hands.R.palm) }
    this.point = { L: v(head.hands.L.point), R: v(head.hands.R.point) }
    this.curl = { L: head.hands.L.curl.map(v), R: head.hands.R.curl.map(v) }
    this.upper = this.rest('upperL').distanceTo(this.rest('foreL'))
    this.lower = this.rest('foreL').distanceTo(this.rest('handL'))
    this.hips = this.id('hips')
    const hand = (s: Side) => ['thumb', 'index', 'mid', 'ring', 'little'].map((f): [number, number] => [this.id(`${f}${s}1`), this.id(`${f}${s}2`)])
    this.fingers = { L: hand('L'), R: hand('R') }
  }

  id(name: string): number {
    const i = this.ids.get(name)
    if (i === undefined) throw new Error(`沒有 ${name} 這根骨頭`)
    return i
  }

  /** 骨頭站好時的位置（人的大小） */
  rest(name: string): Vector3 {
    return this.heads[this.id(name)]
  }

  /** 這一格重新擺：全部回到站好的樣子 */
  clear() {
    this.moved.fill(false)
  }

  /** 腰放在場景的 (x, y, z)，整尊放大 `size` 倍 */
  place(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, size: number) {
    this.size = size
    const m = this.root.makeRotationFromQuaternion(euler(this.q, yaw, pitch, roll)).scale(this.v.setScalar(size))
    const at = this.v.copy(this.heads[this.hips]).applyMatrix4(m)
    m.setPosition(x - at.x, y - at.y, z - at.z)
  }

  /** 整尊平移（手一定要碰到、身體跟過去） */
  shift(x: number, y: number, z: number) {
    const e = this.root.elements
    e[12] += x
    e[13] += y
    e[14] += z
  }

  /** 骨頭繞著自己的頭端轉；`scale` 是順便放大，`dx dy dz` 是再推開多少（人的大小） */
  turn(i: number, q: Quaternion, scale = 1, dx = 0, dy = 0, dz = 0) {
    const h = this.heads[i]
    const m = this.local[i].makeRotationFromQuaternion(q)
    if (scale !== 1) m.scale(this.v.setScalar(scale))
    const at = this.v.copy(h).applyMatrix4(m)
    m.setPosition(h.x - at.x + dx, h.y - at.y + dy, h.z - at.z + dz)
    this.moved[i] = true
  }

  /** 從根算到這一根骨頭為止 */
  private chain(i: number): Matrix4 {
    const p = this.parents[i]
    const from = p < 0 ? this.root : this.chain(p)
    return this.moved[i] ? this.m[i].multiplyMatrices(from, this.local[i]) : this.m[i].copy(from)
  }

  /** 每一根骨頭都算好 */
  solve() {
    for (let i = 0; i < this.m.length; i++) {
      const p = this.parents[i]
      const from = p < 0 ? this.root : this.m[p]
      if (this.moved[i]) this.m[i].multiplyMatrices(from, this.local[i])
      else this.m[i].copy(from)
    }
  }

  /** 骨頭（或它上面的一點 `at`，人的大小）現在在場景的哪裡。要先算過 */
  spot(i: number, out: Vector3, at: Vector3 = this.heads[i]): Vector3 {
    return out.copy(at).applyMatrix4(this.m[i])
  }

  /** 手握著東西的那一點 */
  grasp(side: Side, out: Vector3): Vector3 {
    const i = this.id(`hand${side}`)
    return out.copy(this.heads[i]).addScaledVector(this.point[side], 0.075).addScaledVector(this.palm[side], 0.03).applyMatrix4(this.m[i])
  }

  /** 沒有縮放的方向：骨頭站好時的 `d` 現在朝哪裡 */
  way(i: number, d: Vector3, out: Vector3): Vector3 {
    return out.copy(d).transformDirection(this.m[i])
  }

  /**
   * 手一定要碰到 `to`、手臂卻不夠長：整個身體跟過去（`must` 是跟多少）。要在 `reach` 之前叫
   */
  follow(side: Side, to: Vector3, must: number) {
    const i = this.id(`upper${side}`)
    this.chain(this.parents[i])
    const d = this.v4.copy(to).sub(this.v3.copy(this.heads[i]).applyMatrix4(this.m[this.parents[i]]))
    const l = d.length()
    const over = Math.max(0, l - (this.upper + this.lower) * this.size * 0.965) * must
    if (over > 0) this.shift((d.x / l) * over, (d.y / l) * over, (d.z / l) * over)
  }

  /** 手舉高時肩膀跟著抬、往前伸時往前帶 */
  shrug(side: Side, to: Vector3) {
    const chest = this.chain(this.id('chest'))
    const d = this.v4.copy(to).sub(this.v3.copy(this.rest(`upper${side}`)).applyMatrix4(chest))
    d.applyMatrix3(NORMAL.setFromMatrix4(chest).transpose()).divideScalar(this.size * this.size)
    const up = clamp(d.y / 0.45, -0.4, 1)
    const forward = clamp(d.z / 0.45, -1, 1)
    const sign = SIGN[side]
    this.q.setFromAxisAngle(Z, sign * (0.38 * Math.max(up, 0) + 0.06 * Math.min(up, 0)))
    this.q.multiply(this.q2.setFromAxisAngle(Y, -sign * 0.28 * forward))
    this.turn(this.id(`shoulder${side}`), this.q)
  }

  /** 手伸到場景的 `to`。`pole` 是手肘往哪邊、`fingers` 和 `palm` 是手指和手心的方向（都是場景的方向） */
  reach(side: Side, to: Vector3, pole: Vector3, fingers: Vector3, palm: Vector3) {
    const shoulder = this.id(`shoulder${side}`)
    const sh = this.chain(shoulder)
    const a0 = this.rest(`upper${side}`)
    const b0 = this.rest(`fore${side}`)
    const c0 = this.rest(`hand${side}`)
    const a = this.v.copy(a0).applyMatrix4(sh)
    const l1 = this.upper * this.size
    const l2 = this.lower * this.size
    const d = this.v2.copy(to).sub(a)
    const far = Math.max(d.length(), 1e-6)
    // 太遠：伸直；太近：手肘折起來
    const ok = clamp(far, Math.abs(l1 - l2) * 1.05 + 1e-3, (l1 + l2) * 0.985)
    d.divideScalar(far)
    const x = (l1 * l1 - l2 * l2 + ok * ok) / (2 * ok)
    const h = Math.sqrt(Math.max(l1 * l1 - x * x, 0))
    const off = this.v3.copy(pole).addScaledVector(d, -pole.dot(d)).normalize()
    // 手肘、手腕（減掉肩膀的位置）
    const elbow = this.v4.copy(d).multiplyScalar(x).addScaledVector(off, h)
    const wrist = this.v5.copy(d).multiplyScalar(ok).sub(elbow)
    const world = this.q.setFromRotationMatrix(this.m1.extractRotation(sh)).invert()
    // 上臂：骨頭的方向和手肘的平面都要對；前臂先跟著上臂，再彎過去
    const upper = this.between(this.q2, b0.x - a0.x, b0.y - a0.y, b0.z - a0.z, BACK, elbow, off)
    this.turn(this.id(`upper${side}`), Q1.multiplyQuaternions(world, upper))
    const lower = this.between(this.q3, c0.x - b0.x, c0.y - b0.y, c0.z - b0.z, BACK, wrist, off)
    this.turn(this.id(`fore${side}`), Q1.copy(upper).invert().multiply(lower))
    const back = this.q.copy(lower).invert()
    const p = this.point[side]
    const hand = this.between(this.q2, p.x, p.y, p.z, this.palm[side], fingers, palm)
    this.turn(this.id(`hand${side}`), back.multiply(hand))
  }

  /** 把（方向 `x y z`、平面 `n0`）轉到（`f`、`n`）的角度 */
  private between(out: Quaternion, x: number, y: number, z: number, n0: Vector3, f: Vector3, n: Vector3): Quaternion {
    const from = aim(this.m1, D.set(x, y, z), n0).transpose()
    return out.setFromRotationMatrix(aim(this.m2, f, n).multiply(from))
  }

  /** 手指：`curl` 0 是伸直、1 是握拳；`spread` 是張開多少 */
  grip(side: Side, curl: number, spread: number) {
    this.fingers[side].forEach(([one, two], k) => {
      const axis = this.curl[side][k]
      const thumb = k === 0
      const c = thumb ? curl * 0.6 : curl
      this.q.setFromAxisAngle(axis, c * (thumb ? 0.7 : 1.45))
      if (spread && !thumb) this.q.premultiply(this.q2.setFromAxisAngle(this.palm[side], (k - 2.4) * spread * SIGN[side] * SPREAD))
      this.turn(one, this.q)
      this.turn(two, this.q.setFromAxisAngle(axis, c * (thumb ? 0.9 : 1.6)))
    })
  }

  /** 頭轉過去看場景的一點；`limit` 是能轉多大（1 是正常人） */
  gaze(to: Vector3, limit: number, roll: number) {
    const neck = this.id('neck')
    const head = this.id('head')
    const chest = this.chain(this.id('chest'))
    const eye = this.v.copy(this.heads[head])
    eye.y += 0.08
    const d = this.v2.copy(to).sub(eye.applyMatrix4(chest))
    d.applyMatrix3(NORMAL.setFromMatrix4(chest).transpose()).normalize()
    const yaw = clamp(Math.atan2(d.x, d.z), -1.15 * limit, 1.15 * limit)
    const pitch = clamp(-Math.asin(clamp(d.y, -1, 1)), -0.8 * limit, 0.75 * limit)
    this.turn(neck, euler(this.q, yaw * 0.4, pitch * 0.4, roll * 0.4))
    this.turn(head, euler(this.q, yaw * 0.6, pitch * 0.6, roll * 0.6))
  }

  dispose() {
    this.skeleton.dispose()
  }
}
const D = new Vector3()
const NORMAL = new Matrix3()
