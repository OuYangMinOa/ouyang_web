// 會載著球走的配角：玩具房的火箭、茶山的大鯉魚。位置只跟著物理走，不影響球。
import { Color, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { Mark } from './assets'
import { Fx, Look } from './fx'

const { clamp, damp, smoothstep } = MathUtils

const HOT = [new Color(1, 0.86, 0.5), new Color(1, 0.62, 0.22), new Color(1, 0.94, 0.78)]
const SMOKE = [new Color(0.95, 0.94, 0.92), new Color(0.82, 0.81, 0.8)]
/** 往上飛的角度小於這個（跟垂直方向的餘弦）：到頂了，球自己飛出去、火箭掉頭回家 */
const TOP = 0.8

const SPRAY = [new Color(0.95, 1, 1), new Color(0.78, 0.92, 0.94)]
const GOLD = [new Color(1.7, 1.25, 0.5), new Color(1.6, 0.95, 0.3), new Color(1.8, 1.6, 1.1)]

/** 被載著的球 */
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
  readonly zone: number
  /** 坐進去的時候響什麼 */
  readonly sound = 'launch'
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
    this.zone = mark.zone ?? 0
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

/** 潛到水底多深、沉下去和浮上來各幾秒、化成金光幾秒、多久才再出現 */
const DEEP = 2.1
const SINK = 0.7
const RISE = 1.2
const FADE = 0.8
const AWAY = 1.9
const UP = new Vector3(0, 1, 0)

/**
 * 大鯉魚：平常張著嘴浮在池塘裡。球進了嘴就沉下去，轉個身含著球躍出水面、穿過龍門，把球放在果嶺上，自己化成一道金光；
 * 過一會兒又從水裡冒出來。
 */
export class Carp {
  readonly hole: number
  readonly mover: number
  readonly zone: number
  readonly sound = 'gulp'
  private mode: 'pond' | 'sink' | 'leap' | 'gold' | 'rise' = 'pond'
  private time = 0
  private readonly home = new Vector3()
  /** 停著的時候朝哪邊 */
  private readonly face = new Vector3()
  /** 嘴巴離原點多遠 */
  private readonly reach: number
  private readonly at = new Vector3()
  private readonly way = new Vector3()
  private readonly vel = new Vector3()
  private readonly rest = new Quaternion()
  private readonly spare = { a: new Vector3(), b: new Vector3(), q: new Quaternion(), m: new Matrix4() }

  constructor(mark: Mark) {
    this.home.set(...mark.at)
    this.face.set(...(mark.face ?? [0, 0, 1])).normalize()
    this.way.copy(this.face)
    this.hole = mark.hole ?? 0
    this.mover = mark.mover ?? 0
    this.zone = mark.zone ?? 0
    this.reach = mark.size ?? 1
    this.turn(this.face, this.rest).invert()
  }

  /** 頭朝 `way`、背朝上的那個方向 */
  private turn(way: Vector3, out: Quaternion): Quaternion {
    const { a, m } = this.spare
    return out.setFromRotationMatrix(m.lookAt(a.set(0, 0, 0), way, UP))
  }

  private go(mode: Carp['mode']) {
    this.mode = mode
    this.time = 0
  }

  /** `out`：機關原本的位置，會改成鯉魚現在的位置 */
  update(rider: Rider | null, out: Matrix4, fx: Fx, now: number, dt: number) {
    const { a, b, q, m } = this.spare
    const water = this.home.y - 0.24
    this.time += dt
    if (this.mode === 'pond') {
      if (!rider) return
      this.at.copy(this.home)
      this.way.copy(this.face)
      this.go('sink')
      this.splash(a.copy(this.home).addScaledVector(this.face, this.reach * 0.6).setY(water), 0.6, fx, now)
    }
    let size = 1
    if (this.mode === 'sink') {
      const k = smoothstep(this.time / SINK, 0, 1)
      this.at.copy(this.home).setY(this.home.y - DEEP * k)
      this.way.copy(this.face).setY(this.face.y - 0.9 * k).normalize()
      if (rider && rider.vel.y > 0.5 && rider.at.y > water - 1.0) {
        this.go('leap')
        this.way.copy(rider.vel).normalize()
        this.splash(a.copy(rider.at).setY(water), 1.6, fx, now)
      } else if (!rider && this.time > SINK) this.go('rise')
    }
    if (this.mode === 'leap') {
      if (rider) {
        this.vel.copy(rider.vel)
        this.way.lerp(b.copy(rider.vel).normalize(), 1 - Math.exp(-dt * 12)).normalize()
        this.at.copy(rider.at).addScaledVector(this.way, -this.reach * 0.9)
        if (Math.random() < dt * 70) fx.burst(Look.Drop, a.copy(this.at).addScaledVector(this.way, (Math.random() - 0.7) * this.reach), 2, { up: 0.4, out: 0.8, size: 0.12, life: 0.9, color: SPRAY, alpha: 0.9, fall: 7 }, now)
      } else {
        this.go('gold')
        fx.burst(Look.Star, a.copy(this.at), 90, { up: 1.4, out: 4.2, size: 0.42, life: 1.3, color: GOLD, alpha: 1, fall: 1.2 }, now)
      }
    }
    if (this.mode === 'gold') {
      // 往天上去，愈來愈小，只剩下金光
      this.vel.y = damp(this.vel.y, 5, 2.4, dt)
      this.at.addScaledVector(this.vel, dt)
      this.way.lerp(b.copy(this.vel).normalize(), 1 - Math.exp(-dt * 4)).normalize()
      size = Math.max(0.001, 1 - smoothstep(this.time / FADE, 0, 1))
      if (this.time < FADE * 1.2) fx.burst(Look.Star, this.at, 3, { up: 0.6, out: 1.4 * size + 0.3, size: 0.34, life: 1.1, color: GOLD, alpha: 1, fall: 0.8 }, now)
      if (this.time > AWAY) {
        this.go('rise')
        this.splash(a.copy(this.home).setY(water), 0.7, fx, now)
      }
    }
    if (this.mode === 'rise') {
      const k = smoothstep(this.time / RISE, 0, 1)
      size = 1
      this.at.copy(this.home).setY(this.home.y - DEEP * (1 - k))
      this.way.copy(this.face).setY(this.face.y + 0.5 * Math.sin(Math.PI * k)).normalize()
      if (this.time > RISE) {
        this.go('pond')
        return
      }
    }
    this.turn(this.way, q).multiply(this.rest)
    m.makeTranslation(-this.home.x, -this.home.y, -this.home.z)
    out.compose(this.at, q, b.set(size, size, size)).multiply(m)
  }

  private splash(at: Vector3, big: number, fx: Fx, now: number) {
    fx.burst(Look.Drop, at, Math.round(34 * big), { up: 3.6 * Math.sqrt(big), out: 2.6, size: 0.2, life: 1.1, color: SPRAY, alpha: 0.95, fall: 9 }, now)
    fx.burst(Look.Puff, at, Math.round(12 * big), { up: 0.7, out: 2.0 * big, size: 0.9, life: 0.8, color: SPRAY, alpha: 0.5, fall: 0 }, now)
  }

  carries(rider: Rider | null): boolean {
    return rider !== null && (this.mode === 'sink' || this.mode === 'leap')
  }
}
