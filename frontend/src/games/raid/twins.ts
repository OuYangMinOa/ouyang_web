// 參商怎麼動。長什麼樣子在 `statue.ts`、每一招的姿勢在 `acts.ts`；這裡每一格決定兩尊各在演什麼、
// 從上一個姿勢接過去、打得到的地方在哪裡，還有祂們手上和頭上的東西（劍、飛上天的星、中間那隻眼）。
// 時間都照伺服器給的（`atk`、`side`、`zones`），所以每個人看到的掌都在同一個時間拍下來。
import { Color, Group, PointLight, Vector3, type PerspectiveCamera } from 'three'
import { ASLEEP, blade, bladeWay, clash, dawn, drag, EYE_AT, fall, kneel, MEET, night, palms, rain, rest, ridges, SHANG_BACK, SHANG_HOWL, SHANG_LIES, SHANG_SIDE, SHANG_SKY, SHEN_BACK, SHEN_HOWL, SHEN_LIES, SHEN_SIDE, SHEN_SKY, stars, swapShang, swapShen, type Spot } from './acts'
import type { Body, BossInput } from './body'
import { clamp, wrapAngle, type BossAttack, type Zone } from './online'
import { AT, blank, blend, swing, type Pose } from './poses'
import { PART } from './spec'
import { Statue } from './statue'
import type { StoneMaps } from './stone'
import { Eye, SkyStar, Sword, Thread, Trail } from './twinfx'
import { twinModel } from './twinmodel'
import { Well, WELL } from './well'

/** 兩尊的光、補光（鏡頭這一側） */
const GLOW = [new Color(1, 0.36, 0.12), new Color(0.3, 0.62, 1)]
const BOTH = new Color(1, 0.72, 0.5)
const FILL = [new Color(1, 0.86, 0.78), new Color(0.78, 0.88, 1)]
const RIM = [new Color(1, 0.42, 0.16), new Color(0.28, 0.56, 1)]
/** 誰會哪一招（0 商、1 參、2 兩尊一起） */
const WHO: Record<string, 0 | 1 | 2> = { rain: 0, drag: 0, fall: 0, palms: 1, ridges: 1, blade: 1, stars: 1, swap: 2, clash: 2, night: 2, dawn: 2 }
/** 打贏之後：幾秒開始化成光、幾秒散完 */
export const TWINS_FADE = [1.7, 3.6] as const
const ease = (t: number) => {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

/**
 * 一招演過的預告區：伺服器收掉了也記著（下一掌要從上一掌的地方接過去）。`end` 是這一招自己什麼時候演完
 * （最終階段接著另一招的時候，伺服器會把 `t1` 往後延）；`at` 是追著人跑的光現在在哪（一格一格順過去的）
 */
type Play = { atk: BossAttack; zones: Map<number, Zone>; seen: number; end: number; at: Vector3 | null }
type Ball = { part: number; c: Vector3; r: number; who: 0 | 1 }

/** 一尊現在在演什麼、從哪個姿勢接過來 */
class Actor {
  readonly want: Pose = blank()
  readonly now: Pose = blank()
  private readonly from: Pose = blank()
  private key = ''
  private k = 1
  private time = 1
  /** 姿勢表的 +z 對到場景的哪個方向 */
  yaw = 0
  readonly statue: Statue
  /** 打中閃一下、被重擊晃一下 */
  flash = 0

  constructor(statue: Statue) {
    this.statue = statue
    this.now.set(SHANG_SKY)
  }

  /** 換一件事演：`key` 變了就從現在的樣子花 `seconds` 秒接過去 */
  play(key: string, yaw: number, seconds: number) {
    const jump = wrapAngle(this.yaw - yaw)
    if (key !== this.key) {
      this.from.set(this.now)
      if (Math.abs(jump) > 0.001) swing(this.from, jump)
      this.key = key
      this.k = 0
      this.time = seconds
    } else if (Math.abs(jump) > 0.4 && this.k < 1) swing(this.from, jump)
    this.yaw = yaw
  }

  step(dt: number) {
    this.k = this.time > 0 ? Math.min(1, this.k + dt / this.time) : 1
    if (this.k >= 1) this.now.set(this.want)
    else blend(this.now, this.from, this.want, ease(this.k))
    this.flash = Math.max(0, this.flash - dt * 6)
  }

  /** 不要接，直接就是這個樣子 */
  snap() {
    this.k = 1
    this.now.set(this.want)
    this.statue.settle()
  }
}

export class Twins implements Body {
  readonly bulk = 2.4
  readonly group = new Group()
  yaw = 0
  readonly energy = GLOW[0].clone()
  readonly core = new Vector3(0, 15, 0)
  readonly headPos = new Vector3(0, 19, 0)
  hitT = 0
  readonly shang: Statue
  readonly shen: Statue
  readonly well: Well
  readonly sword: Sword
  readonly eye: Eye
  /** 參的三顆星現在在哪（飛上天的時候是天上的那一顆）、各剩多少（0～1） */
  readonly stars = [new Vector3(), new Vector3(), new Vector3()]
  readonly starLeft = [1, 1, 1]
  /** 兩手中間（曳光從這裡射出去） */
  readonly focus = new Vector3()
  private readonly actors: [Actor, Actor]
  private readonly plays = new Map<number, Play>()
  private readonly light: PointLight
  private readonly spheres: Ball[] = []
  private readonly sky: SkyStar[]
  private readonly links: Thread[]
  private readonly trail: Trail
  private readonly mark: [Thread, Thread]
  private lead: 0 | 1 = 0
  private lastHit: 0 | 1 = 0
  private lay = 0
  private fresh = true
  private joltK = 0
  private joltT = 0
  private readonly joltWay = new Vector3(0, 0, 1)
  private starsUp = 0
  private readonly v = Array.from({ length: 6 }, () => new Vector3())
  private readonly way: [number, number, number] = [0, 1, 0]

  constructor(maps: StoneMaps, fine: boolean) {
    this.shang = new Statue(twinModel('shang'), maps, fine)
    this.shen = new Statue(twinModel('shen'), maps, fine)
    this.actors = [new Actor(this.shang), new Actor(this.shen)]
    this.well = new Well(maps, fine)
    this.sword = new Sword(maps)
    this.eye = new Eye(maps)
    this.trail = new Trail(GLOW[1])
    this.sky = [0, 1, 2].map(() => new SkyStar(GLOW[1]))
    this.links = [0, 1].map(() => new Thread(GLOW[1], 24))
    this.mark = [new Thread(GLOW[0], 28), new Thread(GLOW[1], 28)]
    this.group.add(this.shang.group, this.shen.group, this.well.group, this.sword.group, this.eye.mesh, this.trail.mesh, ...this.sky.map((s) => s.mesh), ...this.links.map((l) => l.mesh), ...this.mark.map((l) => l.mesh))
    this.light = new PointLight(0xffffff, 0, 60, 1.5)
    this.group.add(this.light)
    const ball = (part: number, r: number, who: 0 | 1) => this.spheres.push({ part, c: new Vector3(), r, who })
    // 星、胸口排前面：一樣近的時候算打到弱點
    for (let i = 0; i < 3; i++) ball(PART.star + i, 1.5, 1)
    ball(PART.core, 1.7, 0)
    for (const who of [0, 1] as const) {
      ball(PART.head, 1.6, who)
      for (const r of [2.1, 1.9, 2.5, 2.7, 1.5, 1.5]) ball(PART.body, r, who)
      ball(PART.handL, 1.5, who)
      ball(PART.handR, 1.5, who)
    }
  }

  /** 新的一局：回到還沒出過招的樣子（同一份模型每一場重複用） */
  reset() {
    this.fresh = true
    this.plays.clear()
    this.lead = this.lastHit = 0
    this.starsUp = this.joltK = 0
    this.starLeft.fill(1)
    this.sword.hide()
    this.eye.hide()
    for (const s of this.sky) s.hide()
    for (const a of this.actors) a.flash = 0
  }

  face(yaw: number) {
    this.yaw = yaw
    this.fresh = true
  }

  turn(yaw: number) {
    this.yaw = wrapAngle(yaw)
  }

  flash(amount = 1) {
    const a = this.actors[this.lastHit]
    a.flash = Math.min(1, a.flash + amount)
  }

  jolt(amount: number, x: number, z: number) {
    const len = Math.hypot(x, z) || 1
    this.joltWay.set(x / len, 0, z / len)
    this.joltK = Math.min(1.6, this.joltK + amount)
    this.joltT = 0
  }

  private get main(): Statue {
    return this.actors[this.lead].statue
  }

  handPos(i: number): Vector3 {
    return this.main.hands[i]
  }

  partPos(part: number, out: Vector3): Vector3 {
    if (part >= PART.star) return out.copy(this.stars[Math.min(2, part - PART.star)])
    if (part === PART.head) return out.copy(this.headPos)
    if (part === PART.handL) return out.copy(this.main.hands[0])
    if (part === PART.handR) return out.copy(this.main.hands[1])
    if (part === PART.core) return out.copy(this.eye.on > 0.3 ? this.eye.mesh.position : this.shang.heart)
    return out.copy(this.core)
  }

  randomPoint(out: Vector3): Vector3 {
    // 大多在天上那一尊：胸口到裙襬
    const s = Math.random() < 0.74 ? this.main : this.actors[1 - this.lead].statue
    const k = Math.random()
    out.lerpVectors(s.waist, k < 0.6 ? s.heart : s.head, Math.random())
    const a = Math.random() * Math.PI * 2
    const r = 1.2 + Math.random() * 1.3
    return out.set(out.x + Math.cos(a) * r, out.y + (Math.random() - 0.5) * 2, out.z + Math.sin(a) * r)
  }

  sweep(a: Vector3, b: Vector3, r: number, out: Vector3): number {
    const d = this.v[0].subVectors(b, a)
    const len = d.length()
    if (len < 1e-6) return -1
    d.divideScalar(len)
    let best = Infinity
    let hit: Ball | null = null
    for (const s of this.spheres) {
      if (s.r <= 0) continue
      const m = this.v[1].subVectors(a, s.c)
      const bq = m.dot(d)
      const cq = m.lengthSq() - (s.r + r) ** 2
      if (cq > 0 && bq > 0) continue
      const disc = bq * bq - cq
      if (disc < 0) continue
      // 弱點的球讓半公尺：從旁邊擦過去也算打到它
      const t = Math.max(0, -bq - Math.sqrt(disc)) - (s.part >= PART.star || s.part === PART.core ? 0.6 : 0)
      if (t <= len && t < best) {
        best = t
        hit = s
      }
    }
    if (!hit) return -1
    best = Math.max(0, best)
    this.lastHit = hit.who
    out.copy(a).addScaledVector(d, best)
    this.hitT = best
    return hit.part
  }

  /** 場景的一點 → 面向 `yaw` 那一尊面前的座標 */
  private local(x: number, z: number, yaw = this.yaw): Spot {
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    return { x: x * cos - z * sin, z: x * sin + z * cos }
  }

  /** 面前的座標 → 場景 */
  private world(x: number, y: number, z: number, out: Vector3, yaw = this.yaw): Vector3 {
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    return out.set(x * cos + z * sin, y, -x * sin + z * cos)
  }

  /** 記住這一招的預告區 */
  private follow(atk: BossAttack | null, zones: Zone[], time: number, dt: number): Play | null {
    if (!atk) return null
    let play = this.plays.get(atk.id)
    if (!play) {
      play = { atk, zones: new Map(), seen: time, end: atk.t1, at: null }
      this.plays.set(atk.id, play)
    }
    play.atk = atk
    play.seen = time
    for (const z of zones) {
      if (z.a !== atk.id) continue
      play.zones.set(z.id, z)
      if (z.k !== 'spot') continue
      // 伺服器一秒說 20 次它在哪，中間自己順過去
      const at = this.v[0].set(z.x, 0, z.z)
      if (play.at) play.at.lerp(at, 1 - Math.exp(-dt * 14))
      else play.at = at.clone()
    }
    return play
  }

  /** 一招的姿勢寫進 `out`；`side` 是最終階段往旁邊站多遠 */
  private act(out: Pose, who: 0 | 1, play: Play, clock: number, time: number, side: number, s: BossInput) {
    const { atk } = play
    const t = (clock - atk.t0) / 1000 / atk.w
    const zones = [...play.zones.values()]
    const circles = zones.filter((z) => z.k === 'circle').sort((a, b) => a.t1 - b.t1)
    const spot = (z: { x: number; z: number } | undefined) => (z ? this.local(z.x, z.z) : null)
    /** 往旁邊站：身體跟著挪，手看要不要 */
    const aside = (hands: number) => {
      out[AT.waist] += side
      out[AT.L] += side * hands
      out[AT.R] += side * hands
    }
    switch (atk.kind) {
      case 'rain':
        rain(out, t, (play.end - atk.t0) / 1000 / atk.w, atk.hand)
        aside(1)
        break
      case 'drag': {
        const z = zones.find((q) => q.k === 'spot')
        const at = spot(play.at ?? undefined) ?? this.local(atk.x, atk.z)
        drag(out, t, z ? (clock - z.t1) / 1000 : -1, z ? (z.t2 - clock) / 1000 : 1, { x: at.x - side, z: at.z }, time)
        aside(1)
        out[AT.eye] += side
        break
      }
      case 'fall':
        fall(out, t, spot(circles[0]))
        aside(side ? 1 - ease((t - 0.9) / 0.8) * (1 - ease((t - 4.6) / 0.5)) : 0)
        break
      case 'palms': {
        const n = Math.max(3, circles.length, Math.round(((play.end - atk.t0) / atk.w - 2700) / 900) + 1)
        const at = Array.from({ length: n }, (_, i) => 1.15 + 0.9 * i + (i === n - 1 ? 0.4 : 0))
        palms(out, t, at.map((_, i) => spot(circles[i])), at, atk.hand)
        aside(0.35 * (1 - out[AT.Rx] * 0.5))
        break
      }
      case 'ridges':
        ridges(out, t)
        aside(0.75)
        break
      case 'blade':
        blade(out, t, this.sweeps(play), atk.hand)
        aside(0.6)
        break
      case 'stars':
        stars(out, t)
        aside(1)
        break
      case 'swap':
        if (who) swapShen(out, t)
        else swapShang(out, t)
        break
      case 'clash': {
        const target = atk.target !== null ? s.seat(atk.target) : null
        const last = circles[circles.length - 1]
        // 沒站在中間：商先撲、參再撲一次
        const pair = circles.length > 1 ? circles[who] : circles[0]
        const two = circles.length === 1 && circles[0].p !== 2 && who === 1
        const hit = !circles.length || two ? null : (pair.t1 - atk.t0) / 1000 / atk.w
        const at = pair && !two ? this.local(pair.x, pair.z) : target ? this.local(target.x, target.z) : this.local(last?.x ?? atk.x, last?.z ?? atk.z)
        const a = who ? 0.85 : -0.85
        clash(out, who, t, hit, { x: Math.sin(a) * 17, z: Math.cos(a) * 17 }, at, atk.ok ?? null)
        break
      }
      case 'night':
        night(out, who, t, 8)
        break
      case 'dawn': {
        const [from, to] = s.twins?.dawn ?? [atk.t0 + 1200, atk.t1]
        dawn(out, who, (clock - atk.t0) / 1000, clamp((clock - from) / Math.max(1, to - from), 0, 1), time)
        break
      }
    }
  }

  /** 伐掃幾次 */
  private sweeps(play: Play): number {
    let n = 0
    for (const z of play.zones.values()) if (z.k === 'blade') n++
    return Math.max(1, n)
  }

  update(dt: number, time: number, s: BossInput) {
    const atk = s.dead >= 0 || s.staggered ? null : s.atk
    const side = s.dead >= 0 || s.staggered ? null : s.side
    const swapping = atk?.kind === 'swap'
    if (s.twins) this.lay = s.twins.lay
    // 此起彼落：兩尊的方向一開始就對調，參從原本躺的方向站起來
    if (swapping && !this.plays.has(atk.id)) this.yaw = atk.yaw
    if (this.fresh) this.yaw = s.yaw
    else if (s.dead < 0) this.yaw = wrapAngle(this.yaw + wrapAngle(s.yaw - this.yaw) * Math.min(1, dt * 6))
    const plays = [this.follow(atk, s.zones, time, dt), this.follow(side, s.zones, time, dt)].filter((p) => p !== null)
    for (const [id, p] of this.plays) if (time - p.seen > 4) this.plays.delete(id)

    const last = s.phase >= 3
    this.lead = swapping ? (s.clock - atk.t0 > 1900 ? 1 : 0) : s.phase === 2 ? 1 : last && atk && WHO[atk.kind] === 0 ? 0 : last && atk && WHO[atk.kind] === 1 ? 1 : last ? this.lead : 0
    const asleep = s.awake < 1 && s.dead < 0

    for (const who of [0, 1] as const) {
      const a = this.actors[who]
      const w = a.want
      const play = plays.find((p) => WHO[p.atk.kind] === who || WHO[p.atk.kind] === 2)
      const lies = s.phase === (who ? 1 : 2) && !swapping
      const aside = last ? (who ? 4.6 : -4.6) : 0
      if (s.dead >= 0) {
        a.play('rest', this.yaw, 0.25)
        rest(w, who, s.dead)
      } else if (asleep) {
        this.wake(a, who, s, time)
      } else if (s.staggered && !lies) {
        a.play('kneel', this.yaw, 0.55)
        kneel(w, who, 2, time)
        if (last) swing(w, who ? 0.62 : -0.62)
      } else if (play && !(lies && WHO[play.atk.kind] !== 2)) {
        const { kind } = play.atk
        a.play(`${play.atk.id}`, kind === 'swap' && !who ? this.lay : this.yaw, kind === 'night' ? 1.5 : kind === 'swap' ? 0.3 : kind === 'clash' ? 0.9 : kind === 'dawn' ? 0.8 : 0.4)
        this.act(w, who, play, s.clock, time, aside, s)
      } else if (lies) {
        a.play('lies', this.lay, 0.8)
        this.lying(w, who, time, s)
      } else {
        a.play(last ? 'side' : 'sky', this.yaw, 0.95)
        w.set(last ? (who ? SHEN_SIDE : SHANG_SIDE) : who ? SHEN_SKY : SHANG_SKY)
        this.hover(w, who, time)
        if (s.roar !== 0 && !last) blend(w, w, who ? SHEN_HOWL : SHANG_HOWL, clamp(Math.abs(s.roar) * 1.2, 0, 1))
      }
    }
    if (this.fresh) {
      this.fresh = false
      for (const a of this.actors) a.snap()
    }

    // 被重擊：天上那一尊往後晃再彈回來
    this.joltT += dt
    this.joltK *= Math.exp(-dt * 4.5)
    const jolt = this.joltK * Math.cos(this.joltT * 21)
    const damage = 1 - s.hp
    this.actors.forEach((a, who) => {
      a.step(dt)
      const p = a.now
      const k = who === this.lead ? jolt : jolt * 0.35
      const look = a.statue.look
      look.uCrack.value += (clamp(0.18 + damage * 0.85 + a.flash * 0.1, 0, 1) - look.uCrack.value) * Math.min(1, dt * 3)
      look.uFlash.value = a.flash
      look.uRim.value.copy(RIM[who]).multiplyScalar(0.13 + a.flash * 0.3 + Math.max(0, p[AT.glow] - 1) * 0.25)
      look.uFill.value.copy(FILL[who]).multiplyScalar(who ? 1.35 : 1.1)
      const gone = s.dead >= 0 ? clamp((s.dead - TWINS_FADE[0]) / (TWINS_FADE[1] - TWINS_FADE[0]), 0, 1) : 0
      look.uFade.value = gone
      look.uFlow.value = 1 - gone
      a.statue.group.visible = gone < 1
      if (a.statue.group.visible) a.statue.update(dt, time, p, a.yaw, ground, this.joltWay.x * k * 0.5, this.joltWay.z * k * 0.5)
    })
    this.props(dt, time, s, plays)
    this.settle(dt, time, s)
  }

  /** 浮著：慢慢上下、手跟著動 */
  private hover(p: Pose, who: number, time: number) {
    const t = time + who * 1.9
    p[AT.waist + 1] += 0.34 * Math.sin(t * 0.9)
    p[AT.L + 1] += 0.42 * Math.sin(t * 0.9 - 0.6)
    p[AT.R + 1] += 0.42 * Math.sin(t * 0.9 - 0.9)
    p[AT.L] += 0.3 * Math.sin(t * 0.53)
    p[AT.R] -= 0.3 * Math.sin(t * 0.53 + 0.7)
    p[AT.yaw] += 0.05 * Math.sin(t * 0.47)
    p[AT.tilt] += 0.05 * Math.sin(t * 0.61)
    p[AT.turn] += 0.3 * Math.sin(t * 0.31)
  }

  /** 倒在井邊：喘氣；天上那一尊彎下來、又剛好在同一邊的時候往井裡滑開 */
  private lying(p: Pose, who: 0 | 1, time: number, s: BossInput) {
    const other = this.actors[1 - who]
    const low = clamp((10.5 - other.now[AT.waist + 1]) / 4, 0, 1)
    const same = ease((Math.cos(wrapAngle(this.yaw - this.lay)) - 0.1) / 0.6)
    blend(p, who ? SHEN_LIES : SHANG_LIES, who ? SHEN_BACK : SHANG_BACK, ease(low * same))
    const breath = Math.sin(time * (who ? 2.1 : 1.3))
    p[AT.waist + 1] += 0.12 * breath
    p[AT.chest + 1] += 0.045 * breath
    if (who) {
      // 參伏著，還是盯著人看
      const at = s.atk?.target != null ? s.seat(s.atk.target) : null
      if (at) {
        const to = this.local(at.x, at.z, this.lay)
        if (to.z > 4) p.set([to.x, 2, to.z], AT.eye)
      }
      p[AT.mouth] = 0.12 + 0.1 * breath
    } else p[AT.glow] = 0.85 + 0.15 * breath
  }

  /** 開場：兩尊閉著眼睛、手快碰到；睜眼的那一刻被扯開，參掉到井邊、商升到正中間 */
  private wake(a: Actor, who: 0 | 1, s: BossInput, time: number) {
    const w = a.want
    if (s.awake < 0.32) {
      a.play('asleep', this.yaw, 0.01)
      blend(w, ASLEEP[who], MEET[who], ease((s.awake - 0.17) / 0.06))
      w[AT.waist + 1] += 0.2 * Math.sin(time * 0.7 + who)
      return
    }
    if (who) {
      a.play('lies', this.lay, 1.15)
      this.lying(w, 1, time, s)
      return
    }
    a.play('sky', this.yaw, 1.3)
    w.set(SHANG_SKY)
    this.hover(w, 0, time)
    if (s.roar !== 0) blend(w, w, SHANG_HOWL, clamp(Math.abs(s.roar) * 1.2, 0, 1))
  }

  /** 手上和頭上的東西 */
  private props(dt: number, time: number, s: BossInput, plays: Play[]) {
    const [v0, v1, v2, v3] = this.v
    const shen = this.actors[1]
    const find = (kind: string) => plays.find((p) => p.atk.kind === kind)

    // 伐
    const cut = find('blade')
    if (cut) {
      const n = this.sweeps(cut)
      const t = (s.clock - cut.atk.t0) / 1000 / cut.atk.w
      const right = cut.atk.hand === 1
      const now = bladeWay(this.way, t, n, cut.atk.hand)
      const grip = this.shen.fig.grasp(right ? 'R' : 'L', v0)
      const way = this.world(this.way[0], this.way[1], this.way[2], v1)
      if (now.low > 0) {
        // 掃的時候劍尖貼著地：離地一公尺左右
        const tip = this.world(Math.sin(now.a) * 30, 1, Math.cos(now.a) * 30, v2).sub(grip).normalize()
        way.lerp(tip, ease(now.low)).normalize()
      }
      this.sword.set(grip, way, now.grown, time)
      const long = this.sword.long * now.grown
      this.trail.step(dt, v2.copy(grip).addScaledVector(way, long * 0.12), v3.copy(grip).addScaledVector(way, long), now.swing || now.chop ? 1 : 0)
    } else {
      this.sword.hide()
      this.trail.step(dt, v0, v0, 0)
    }

    // 三顆星：碎了的縮起來；三星在天的時候飛到光柱上面
    const up = find('stars')
    this.starsUp = up ? clamp((s.clock - up.atk.t0 - 420 * up.atk.w) / 120, 0, 1) : Math.max(0, this.starsUp - dt * 1.6)
    const pillars: (Zone | undefined)[] = [undefined, undefined, undefined]
    if (up) for (const z of up.zones.values()) if (z.k === 'pillar') pillars[z.star] = z
    for (let i = 0; i < 3; i++) {
      const left = s.twins?.stars[i] ?? 1
      this.starLeft[i] += ((left > 0 ? 0.45 + 0.55 * left : 0) - this.starLeft[i]) * Math.min(1, dt * 7)
      const home = this.shen.stars[i]
      const z = pillars[i]
      const flying = this.starsUp > 0 && z?.k === 'pillar'
      this.shen.lit[i] = flying ? 0 : this.starLeft[i]
      this.shen.look.uStar.value.setComponent(i, flying ? 0.05 : this.starLeft[i] * (0.6 + 0.4 * shen.now[AT.open]) * (1 + (s.twins && s.twins.star > 1.6 ? 0.35 + 0.25 * Math.sin(time * 7 + i) : 0)))
      const star = this.sky[i]
      if (flying && up) {
        const t = (s.clock - up.atk.t0) / 1000 / up.atk.w
        const k = clamp((t - 0.5 - i * 0.05) / 0.85, 0, 1)
        const walk = Math.max(0, (s.clock - z.t1 - z.go) / 1000)
        const x = z.x + z.vx * walk
        const zz = z.z + z.vz * walk
        const top = v0.set(x * 0.86, 25 + 2.6 * (i - 1), zz * 0.72)
        const e = 1 - (1 - k) ** 3
        this.stars[i].lerpVectors(home, top, e)
        this.stars[i].y += Math.sin(k * Math.PI) * 3
        const beat = s.clock > z.t1 ? Math.exp(-(s.clock - z.t1) / 200) : 0
        star.set(this.stars[i], (1.5 + 1.1 * k) * (1 + 0.5 * beat) * this.starsUp, time + i)
      } else {
        this.stars[i].copy(home)
        star.hide()
      }
    }
    for (let i = 0; i < 2; i++) {
      const on = up && pillars[i] && pillars[i + 1] ? ease((s.clock - up.atk.t0 - 1300 * up.atk.w) / 200) * this.starsUp : 0
      this.links[i].set(this.stars[i], this.stars[i + 1], 0.09, 0, on * 0.8, time)
    }

    // 日尋干戈：兩條線連到被鎖定的人身上
    const duel = find('clash')
    const target = duel && duel.atk.target !== null ? s.seat(duel.atk.target) : null
    const locked = duel && target ? ease((s.clock - duel.atk.t0 - 500) / 300) * (1 - ease((s.clock - duel.atk.t0 - 3000 * duel.atk.w) / 200)) : 0
    this.mark.forEach((m, i) => {
      const from = i ? this.shen.heart : this.shang.heart
      m.set(from, target ? v0.copy(target).setY(target.y + 1.3) : from, 0.1, 1.8, locked, time)
    })

    // 兩張臉中間那隻眼
    const end = find('dawn')
    this.world(EYE_AT[0], EYE_AT[1], EYE_AT[2], v0)
    if (end) {
      const [from, to] = s.twins?.dawn ?? [end.atk.t0 + 1200, end.atk.t1]
      const k = clamp((s.clock - from) / Math.max(1, to - from), 0, 1)
      const on = ease((s.clock - end.atk.t0 - 700) / 600)
      this.eye.set(v0, (3.4 + 1.6 * k) * (1 + 0.02 * Math.sin(time * 22)) * (1 + this.actors[this.lastHit].flash * 0.05), ease((s.clock - end.atk.t0 - 800) / 700) * (0.5 + 0.5 * ease(k * 1.4)), on, 0.05 + 0.6 * ease((k - 0.8) / 0.2) + this.actors[this.lastHit].flash * 0.3, time)
    } else if (s.dead >= 0 && s.dead < 0.35) this.eye.set(v0, 5 * (1 + 2 * ease(s.dead / 0.2)), 1, 1 - ease(s.dead / 0.2), 1, time)
    else this.eye.hide()
    this.focus.addVectors(this.shang.hands[0], this.shang.hands[1]).multiplyScalar(0.5).lerp(this.shang.heart, -0.12)
  }

  /** 特效的中心、光、打得到的球 */
  private settle(dt: number, time: number, s: BossInput) {
    const [a, b] = this.actors
    const last = s.phase >= 3
    const main = this.main
    const [v0] = this.v
    // 大招落在哪：天上那一尊的胸口；最終階段在兩尊中間，同輝是那隻眼
    if (this.eye.on > 0.3) v0.copy(this.eye.mesh.position)
    else if (last) v0.addVectors(this.shang.heart, this.shen.heart).multiplyScalar(0.5)
    else v0.copy(main.heart)
    const k = 1 - Math.exp(-dt * 7)
    this.core.lerp(v0, k)
    this.headPos.copy(main.head)
    if (last && this.eye.on > 0.3) this.headPos.copy(this.eye.mesh.position)
    this.energy.lerp(last ? BOTH : GLOW[this.lead], 1 - Math.exp(-dt * 2.5))

    const left = s.dead >= 0 ? clamp(1 - (s.dead - TWINS_FADE[0]) / 1.5, 0, 1) : 1
    const awake = 0.2 + 0.8 * clamp(s.awake * 1.4 - 0.4, 0, 1)
    this.light.color.copy(this.energy)
    // 燈在祂前面低一點的地方：照亮地板和人，不要把祂自己照白
    this.light.position.copy(this.core).addScaledVector(main.front, 6.5).setY(Math.max(3, this.core.y - 5))
    this.light.intensity = (44 + 60 * Math.max(0, main === this.shang ? a.now[AT.glow] - 0.8 : b.now[AT.glow] - 0.8) + main.look.uFlash.value * 40) * left * awake
    const fire = last ? 1 : this.lead ? 0.28 : 1
    const ice = last ? 1 : this.lead ? 1 : 0.28
    this.well.update(dt, time, fire * awake, ice * awake, s.dead >= 0 ? 1 + 2 * ease((s.dead - 1.4) / 1.2) : 1)

    let i = 0
    const put = (at: Vector3, r: number) => {
      const q = this.spheres[i++]
      q.c.copy(at)
      q.r = r
    }
    const alive = s.dead < 0
    for (let j = 0; j < 3; j++) put(this.stars[j], alive && this.starLeft[j] > 0.1 ? 1.55 : 0)
    const eye = this.eye.on > 0.3
    put(eye ? this.eye.mesh.position : this.shang.heart, !alive ? 0 : eye ? 2.9 : 1.75)
    for (const st of [this.shang, this.shen]) {
      put(st.head, alive ? 1.6 : 0)
      const down = v0.subVectors(st.waist, st.heart).normalize()
      put(this.v[1].lerpVectors(st.heart, st.waist, 0.12), alive ? 2 : 0)
      put(st.waist, alive ? 1.9 : 0)
      put(this.v[1].copy(st.waist).addScaledVector(down, 2.6), alive ? 2.4 : 0)
      put(this.v[1].copy(st.waist).addScaledVector(down, 5), alive ? 2.5 : 0)
      // 手臂
      put(this.v[1].lerpVectors(st.heart, st.hands[0], 0.55), alive ? 1.2 : 0)
      put(this.v[1].lerpVectors(st.heart, st.hands[1], 0.55), alive ? 1.2 : 0)
      put(st.hands[0], alive ? 1.5 : 0)
      put(st.hands[1], alive ? 1.5 : 0)
    }
  }

  /** 鏡頭：井的星雲、眼睛要對著看的人 */
  look(camera: PerspectiveCamera) {
    this.eye.face(camera)
    for (const s of this.sky) s.face(camera)
  }

  /** 換了畫質：石頭的貼圖重做過 */
  wear(maps: StoneMaps) {
    for (const st of [this.shang, this.shen]) {
      st.look.tDetail.value = maps.detail
      st.look.tCracks.value = maps.cracks
    }
    this.well.wear(maps)
    this.sword.wear(maps)
    this.eye.wear(maps)
  }

  dispose() {
    this.shang.dispose()
    this.shen.dispose()
    this.well.dispose()
    this.sword.dispose()
    this.eye.dispose()
    this.trail.dispose()
    for (const x of [...this.sky, ...this.links, ...this.mark]) x.dispose()
    this.group.removeFromParent()
  }
}

/** 頭髮和衣襬碰到什麼：井裡是空的、井緣高一截、外面是地板 */
function ground(x: number, z: number): number {
  const r = x * x + z * z
  return r > (WELL + 1.6) ** 2 ? 0.1 : r > (WELL - 0.4) ** 2 ? 0.74 : -9
}
