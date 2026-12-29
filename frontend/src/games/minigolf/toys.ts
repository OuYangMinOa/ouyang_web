// 會載著球走的配角：玩具房的火箭、茶山的大鯉魚、蘭嶼的飛魚；還有澎湖的煙火。位置只跟著物理走，不影響球。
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
 * 過一會兒又從水裡冒出來。飛魚也一樣，只是可以一路跳好幾次，放開球以後自己再滑一段、鑽回海裡。
 */
export class Carp {
  readonly hole: number
  readonly mover: number
  readonly zone: number
  /** 飛魚自己有 `enter` 的聲音 */
  readonly sound: string | null
  private mode: 'pond' | 'sink' | 'leap' | 'gold' | 'glide' | 'rise' = 'pond'
  /** 放開球以後：化成金光，還是自己飛走 */
  private readonly glides: boolean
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
    this.glides = mark.kind === 'flyfish'
    this.sound = this.glides ? null : 'gulp'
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
        const under = this.at.y < water
        this.way.lerp(b.copy(rider.vel).normalize(), 1 - Math.exp(-dt * 12)).normalize()
        this.at.copy(rider.at).addScaledVector(this.way, -this.reach * 0.9)
        // 連跳好幾次：每次鑽進、鑽出水面都濺一下
        if (this.glides && under !== this.at.y < water) this.splash(a.copy(this.at).setY(water), 1.1, fx, now)
        if (Math.random() < dt * 70) fx.burst(Look.Drop, a.copy(this.at).addScaledVector(this.way, (Math.random() - 0.7) * this.reach), 2, { up: 0.4, out: 0.8, size: 0.12, life: 0.9, color: SPRAY, alpha: 0.9, fall: 7 }, now)
      } else if (this.glides) this.go('glide')
      else {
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
    if (this.mode === 'glide') {
      const above = this.at.y > water - 0.9
      this.vel.y -= 7.5 * dt
      if (above) {
        this.at.addScaledVector(this.vel, dt)
        this.way.lerp(b.copy(this.vel).normalize(), 1 - Math.exp(-dt * 6)).normalize()
        if (this.at.y <= water - 0.9) this.splash(a.copy(this.at).setY(water), 1.3, fx, now)
      }
      // 游回來：在水底下，看不到
      if (this.time > AWAY + 0.8) {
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

/** 煙火的顏色：外圈、裡面那一圈 */
const BURST: [Color, Color][] = [
  [new Color(2.6, 0.5, 0.5), new Color(2.4, 1.9, 0.9)],
  [new Color(0.5, 1.5, 2.9), new Color(2.2, 2.3, 2.5)],
  [new Color(2.3, 0.6, 2.4), new Color(0.6, 1.7, 2.6)],
  [new Color(0.6, 2.4, 0.9), new Color(2.5, 2.1, 0.7)],
  [new Color(2.8, 1.5, 0.4), new Color(2.6, 0.5, 0.7)],
]
const WILLOW = [new Color(2.6, 1.7, 0.6), new Color(2.3, 1.3, 0.4)]
const PINK = [new Color(2.9, 0.7, 1.3), new Color(2.8, 1.0, 1.5)]
/** 升空要幾秒、每座船隔幾秒放一發 */
const CLIMB = 1.35
const EVERY = 6.4
/** 進最後一洞：一發一發接著放幾秒（自己的球進洞放久一點）、隔幾秒一發、升空要幾秒、升到平常的幾成（放低一點，抬頭看得到整朵）、
 * 遠的船往看的人這邊飛，在幾公尺外炸開、左右散開幾公尺、比平常大幾倍 */
const SALUTE = { long: 9, short: 4, every: 0.34, climb: 0.95, high: 0.8, near: 17, wide: 9, big: 1.25 }

/** 澎湖的煙火：每艘船照著地圖的時鐘輪流放，同一個房間的人看到的是同一場；有人打進最後一洞就全部一起放 */
export class Fireworks {
  private readonly pads: { at: Vector3; high: number; last: number }[]
  /** 正在往上飛的 */
  private readonly shells: { at: Vector3; top: number; lean: [number, number]; climb: number; big: number; since: number; seed: number }[] = []
  private party = { since: 0, until: -Infinity, volley: 0 }
  /** 正前方的那一艘、從哪裡看 */
  private front = 0
  private readonly from = new Vector3()
  private readonly spare = { a: new Vector3(), v: new Vector3(), x: new Vector3() }

  constructor(marks: Mark[]) {
    this.pads = marks.filter((m) => m.kind === 'firework').map((m) => ({ at: new Vector3(...m.at), high: m.size ?? 12, last: -1 }))
  }

  /** 站在 `from`、鏡頭在 `yaw` 那邊：最靠近畫面中間的是哪一艘，鏡頭要轉到哪裡才會正對著它 */
  face(from: Vector3, yaw: number): number {
    let best = yaw
    let least = Infinity
    this.from.copy(from)
    this.pads.forEach(({ at }, i) => {
      const y = Math.atan2(from.x - at.x, from.z - at.z)
      const off = 1 - Math.cos(y - yaw)
      if (off >= least) return
      least = off
      best = y
      this.front = i
    })
    return best
  }

  /** 全部一起放，正前方的那一艘放最多。`mine`：看著的那顆球進洞了，放久一點 */
  salute(now: number, mine: boolean) {
    const until = now + (mine ? SALUTE.long : SALUTE.short)
    if (now < this.party.until) this.party.until = Math.max(this.party.until, until)
    else this.party = { since: now, until, volley: 0 }
  }

  /** `second`：地圖的時鐘；`eye`：從哪裡看（愛心要轉過來）；`hear`：升空、炸開的時候響一聲 */
  update(second: number, eye: Vector3, fx: Fx, now: number, dt: number, few: boolean, hear: (name: 'launch' | 'firework', at: Vector3) => void) {
    this.pads.forEach((p, i) => {
      const turn = second / EVERY + i * 0.37
      const n = Math.floor(turn)
      if (p.last >= 0 && n !== p.last) {
        this.fire(p, now, n * 7 + i * 13)
        hear('launch', p.at)
      }
      p.last = n
    })
    const show = this.party
    if (now < show.until && this.pads.length > 0) {
      const n = Math.floor((now - show.since) / SALUTE.every)
      for (; show.volley <= n; show.volley++) this.fire(this.pads[show.volley % 3 === 2 ? (show.volley * 2) % this.pads.length : this.front], now, show.volley * 7 + 2, true)
    }
    const { a, v } = this.spare
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i]
      const k = (now - s.since) / s.climb
      const y = (q: number) => s.at.y + s.top * (1 - (1 - q) * (1 - q))
      if (k >= 1) {
        this.shells.splice(i, 1)
        a.set(s.at.x + s.lean[0], y(1), s.at.z + s.lean[1])
        this.burst(a, s.seed, eye, fx, now, few, s.big)
        hear('firework', a)
        continue
      }
      for (let n = dt * 70; n > 0; n--) {
        if (Math.random() > n) break
        const q = Math.max(0, k - (Math.random() * dt) / s.climb)
        a.set(s.at.x + s.lean[0] * q + Math.sin(k * 9 + s.seed) * 0.08, y(q), s.at.z + s.lean[1] * q)
        fx.add(Look.Spark, a, v.set((Math.random() - 0.5) * 0.8, -1.5 - Math.random() * 2, (Math.random() - 0.5) * 0.8), 0.17, 0.5, WILLOW[0], 0.9, 1.5, now)
      }
    }
  }

  private fire(p: { at: Vector3; high: number }, now: number, turn: number, party = false) {
    if (this.shells.length >= 14) return
    // 開場倒數的時候，地圖的時鐘是負的
    const seed = Math.abs(turn)
    // 每一發往不同的方向斜一點，不會都擠在同一個地方炸開
    const u = (seed * 0.618) % 1
    const top = p.high * (0.88 + 0.24 * ((seed * 0.37) % 1))
    if (!party) {
      const q = seed * 2.39996
      const r = 0.8 + 1.7 * u
      this.shells.push({ at: p.at, top, lean: [Math.cos(q) * r, Math.sin(q) * r], climb: CLIMB, big: 1, since: now, seed })
      return
    }
    const [x, z] = [this.from.x - p.at.x, this.from.z - p.at.z]
    const far = Math.max(1, Math.hypot(x, z))
    const near = Math.max(0, far - SALUTE.near) / far
    const side = ((u * 2 - 1) * SALUTE.wide) / far
    this.shells.push({ at: p.at, top: top * SALUTE.high, lean: [x * near - z * side, z * near + x * side], climb: SALUTE.climb, big: SALUTE.big, since: now, seed })
  }

  private burst(at: Vector3, seed: number, eye: Vector3, fx: Fx, now: number, few: boolean, big: number) {
    const { v, x } = this.spare
    const kind = seed % 5
    const [outer, inner] = BURST[Math.floor(seed / 5) % BURST.length]
    const many = (n: number) => Math.round(few ? n * 0.5 : n)
    const ball = (n: number, speed: number, color: Color, size: number, life: number, fall: number) => {
      for (let i = 0; i < n; i++) {
        // 球面上平均散開
        const h = 1 - (2 * (i + 0.5)) / n
        const r = Math.sqrt(1 - h * h)
        const q = i * 2.39996 + seed
        const s = big * speed * (0.93 + Math.random() * 0.14)
        fx.add(Look.Spark, at, v.set(Math.cos(q) * r * s, h * s, Math.sin(q) * r * s), size * big, life * (0.85 + Math.random() * 0.3), color, 1, fall, now)
      }
    }
    fx.add(Look.Star, at, v.set(0, 0, 0), 7, 0.35, inner, 0.9, 0, now)
    if (kind === 2) {
      // 愛心：正對著看的人
      x.set(eye.z - at.z, 0, at.x - eye.x).normalize()
      const n = many(64)
      for (let i = 0; i < n * 2; i++) {
        const t = (i / n) * Math.PI * 2
        const k = big * (i < n ? 1 : 0.55)
        const u = Math.sin(t) ** 3 * 9.5 * k
        const w = ((13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16) * 9.5 * k + 1
        fx.add(Look.Spark, at, v.set(x.x * u, w, x.z * u), 0.34 * big, 1.9, PINK[i < n ? 0 : 1], 1, 0.9, now)
      }
    } else if (kind === 4) {
      // 金柳：慢慢垂下來
      ball(many(90), 8, WILLOW[0], 0.30, 2.9, 2.6)
      ball(many(40), 5, WILLOW[1], 0.26, 2.6, 2.4)
    } else {
      ball(many(100), 11.5, outer, 0.36, 1.9, 1.5)
      ball(many(46), 6, inner, 0.32, 1.7, 1.3)
    }
  }
}
