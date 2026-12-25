// 玩具房裡會動的配角：載球升空的火箭、一直繞圈的小火車。位置只跟著物理走，不影響球。
import { Color, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { Mark } from './assets'
import { Fx, Look } from './fx'

const { clamp, damp } = MathUtils

const HOT = [new Color(1, 0.86, 0.5), new Color(1, 0.62, 0.22), new Color(1, 0.94, 0.78)]
const SMOKE = [new Color(0.95, 0.94, 0.92), new Color(0.82, 0.81, 0.8)]
/** 往上飛的角度小於這個（跟垂直方向的餘弦）：到頂了，球自己飛出去、火箭掉頭回家 */
const TOP = 0.8

/** 坐在火箭裡的球 */
export interface Rider {
  at: Vector3
  vel: Vector3
}

/**
 * 火箭：球坐進去就點火，把球送到最高點，自己再噴著火慢慢降落回發射台。
 * 同時好幾個人搭的時候，火箭跟著 `update` 給的那一個。
 */
export class Rocket {
  readonly hole: number
  readonly mover: number
  /** 離發射台多遠 */
  private readonly off = new Vector3()
  private readonly home = new Vector3()
  private readonly lift: number
  private mode: 'pad' | 'wait' | 'fly' | 'back' = 'pad'
  private speed = 0
  private tilt = new Quaternion()
  private puff = 0
  private readonly spare = { a: new Vector3(), b: new Vector3(), q: new Quaternion(), m: new Matrix4() }

  constructor(mark: Mark) {
    this.home.set(...mark.at)
    this.hole = mark.hole ?? 0
    this.mover = mark.mover ?? 0
    this.lift = mark.size ?? 0.9
  }

  /** `out`：機關原本的位置，會改成火箭現在的位置 */
  update(rider: Rider | null, out: Matrix4, fx: Fx, now: number, dt: number) {
    const { a, b, q, m } = this.spare
    const way = rider ? rider.vel.length() : 0
    if (rider && way < 0.01) {
      this.mode = 'wait'
      this.off.multiplyScalar(Math.exp(-dt * 9))
      this.speed = 0
    } else if (rider && (this.mode === 'wait' || this.mode === 'fly')) {
      if (rider.vel.y / way > TOP) {
        this.mode = 'fly'
        this.speed = way
        this.off.copy(rider.at).sub(this.home)
        this.off.y -= this.lift
      } else this.mode = 'back'
    } else if (!rider && (this.mode === 'wait' || this.mode === 'fly')) this.mode = 'back'

    if (this.mode === 'back') {
      // 先往上滑一段，再掉下來；快到地面時減速
      const down = -clamp(this.off.y * 1.1, 0.9, 11)
      this.speed = this.speed > 0 ? this.speed - 15 * dt : damp(this.speed, down, 2.2, dt)
      this.off.y += this.speed * dt
      this.off.x = damp(this.off.x, 0, 0.9, dt)
      this.off.z = damp(this.off.z, 0, 0.9, dt)
      if (this.off.y <= 0) {
        this.off.set(0, 0, 0)
        this.mode = 'pad'
        fx.burst(Look.Puff, a.copy(this.home).setY(this.home.y + 0.3), 16, { up: 0.5, out: 3.2, size: 0.7, life: 0.9, color: SMOKE, alpha: 0.6, fall: 0 }, now)
      }
    }

    // 朝著飛的方向斜一點
    if (this.mode === 'fly' && rider) q.setFromUnitVectors(a.set(0, 1, 0), b.copy(rider.vel).normalize())
    else q.identity()
    this.tilt.slerp(q, 1 - Math.exp(-dt * 5))
    const shake = this.mode === 'wait' ? 0.012 : 0
    a.copy(this.home).add(this.off)
    m.makeTranslation(-this.home.x, -this.home.y, -this.home.z)
    out.makeRotationFromQuaternion(this.tilt).multiply(m)
    out.elements[12] += a.x + (Math.random() - 0.5) * shake
    out.elements[13] += a.y
    out.elements[14] += a.z + (Math.random() - 0.5) * shake

    this.exhaust(a, fx, now, dt)
  }

  /** 尾巴的火和煙：點火的時候往旁邊滾，飛的時候往下噴 */
  private exhaust(at: Vector3, fx: Fx, now: number, dt: number) {
    if (this.mode === 'pad') return
    this.puff += dt * 64
    const { b } = this.spare
    for (; this.puff > 1; this.puff--) {
      const low = this.mode === 'wait' || at.y - this.home.y < 1.5
      const strong = this.mode === 'back' ? 0.55 : 1
      at.y -= 0.05
      if (!(this.mode === 'back' && this.speed > 0)) fx.burst(Look.Flame, at, 1, { up: 0, out: 0.35, size: 1.05 * strong, life: 0.3, color: HOT, alpha: 0.9, fall: 0, way: b.set(0, low ? -1.2 : -9 * strong, 0), spread: 0.16 }, now)
      if (Math.random() < (low ? 0.65 : 0.32) * strong) fx.burst(Look.Smoke, at, 1, { up: low ? 0.25 : 0, out: low ? 4.6 : 0.5, size: low ? 1.1 : 0.95, life: low ? 1.9 : 1.5, color: SMOKE, alpha: 0.42, fall: 0, way: b.set(0, low ? 0 : -3, 0), spread: 0.4 }, now)
      at.y += 0.05
    }
  }

  /** 球是不是坐在火箭裡（到頂之後就是自己飛） */
  carries(rider: Rider | null): boolean {
    return rider !== null && (this.mode === 'wait' || this.mode === 'fly')
  }
}
