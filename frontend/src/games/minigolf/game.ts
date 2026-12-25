// 遊戲的主迴圈：對時、算物理、修正、鏡頭、特效。畫面上的字和按鈕在 `Hud.tsx`、`index.tsx`。
//
// 伺服器每次送來的是「一小段時間以前、已經定案」的球，加上那之後的每一桿；這裡用同一份物理往前算到現在。
// 自己打的那一桿不等伺服器，馬上就動；伺服器沒收下（例如球剛好被撞走）再修正回來。
import { Color, Matrix4, Vector3 } from 'three'
import { ClockSync } from '../shared/clock'
import { load as recall, save } from '../shared/storage'
import { guessQuality } from '../raid/gpu'
import { loadCourse, type Light, type Mark } from './assets'
import { Arrow, BallView, Flag, loadProps, Putter, type Props } from './balls'
import { Rig } from './camera'
import { Fx, Look } from './fx'
import { Input } from './input'
import { HZ, Mat, Phase, Physics, RADIUS, What, type GolfEvent } from './physics'
import { Sounds } from './sounds'
import { Rocket, type Rider } from './toys'
import type { GolfParty, GolfShot, GolfView, MapId } from './types'
import { View, type Quality } from './view'

export type QualitySetting = 'auto' | Quality

/** 開場從洞口飛回發球點幾秒（後端的 INTRO_TIME 要比它長一點） */
const FLY = 3.6
/** 大廳背景的每一個鏡頭幾秒 */
const SCENE = 10
/** 大廳左邊的選單多寬（像素，見 minigolf.css 的 .gf-side） */
const MENU = 450

export type Signal =
  /** 有人進洞 */
  | { type: 'cup'; seat: number }
  /** 物理跟伺服器不同版：要重新整理 */
  | { type: 'stale' }
  /** 觀戰的對象換了 */
  | { type: 'focus'; seat: number }
  | { type: 'key'; code: string }

/** 每一格交給介面的東西 */
export interface HudFrame {
  power: number | null
  last: number | null
  /** 輪到自己打 */
  ready: boolean
  /** 自己的球還在滾 */
  rolling: boolean
  /** 名牌：座位、畫面上的位置（像素）、多明顯 */
  tags: { seat: number; x: number; y: number; show: number }[]
  /** 離洞口幾公尺 */
  far: number | null
  flying: boolean
}

type Act = (a: GolfParty['action']) => void

interface Mine {
  id: number
  shot: GolfShot
}

const LIGHT: Light = { up: [1, 1, 1], down: [0.5, 0.5, 0.5], sun: 1 }

export class GolfGame {
  readonly input = new Input()
  readonly sounds = new Sounds()
  readonly canvas: HTMLCanvasElement
  private view: View
  private rig = new Rig()
  private physics!: Physics
  private props!: Props
  private clock = new ClockSync()
  /** 伺服器的時間比 performance.now() 快多少，慢慢跟上對時的結果 */
  private shift = Infinity
  private shiftAt = 0
  private map: MapId | null = null
  private wanted: MapId | null = null
  private loading: Promise<boolean> | null = null
  private state: GolfView | null = null
  private viewAt = 0
  /** 物理開的是哪一局的哪一洞 */
  private opened = ''
  private balls: BallView[] = []
  private colors: Color[] = []
  private flag!: Flag
  private putter!: Putter
  private arrow!: Arrow
  private fx: Fx
  private act: Act = () => {}
  private mine: Mine[] = []
  private nextId = 1
  private last: number | null
  private focusSeat = 0
  /** 自己打完之後，手動換過觀戰的對象 */
  private picked = false
  private scene = { n: 0, time: 0 }
  private then = 0
  private frameId = 0
  private frames = { sum: 0, count: 0 }
  private setting: QualitySetting
  private smoke = 0
  /** 正在噴的水柱 */
  private gush: { at: Vector3; size: number; until: number } | null = null
  private rocket: Rocket | null = null
  private rider: Rider = { at: new Vector3(), vel: new Vector3() }
  /** 固定拍子的聲音各響到第幾下 */
  private beats = new Map<Mark, number>()
  /** 這一洞剩幾秒 */
  private left = 99
  private spare = { a: new Vector3(), b: new Vector3(), c: new Vector3(), m: new Matrix4() }
  private under = new Vector3()
  private observer: ResizeObserver
  private signal: (s: Signal) => void
  private draw: (f: HudFrame) => void
  private pops = new Map<number, number>()

  constructor(host: HTMLElement, signal: (s: Signal) => void, draw: (f: HudFrame) => void) {
    this.signal = signal
    this.draw = draw
    this.canvas = document.createElement('canvas')
    host.append(this.canvas)
    this.setting = recall<QualitySetting>('golf:quality', 'auto')
    this.last = recall<number | null>('golf:last', null)
    this.view = new View(this.canvas, 'medium')
    this.view.setQuality(this.setting === 'auto' ? guessQuality(this.view.renderer.getContext()) : this.setting)
    this.fx = new Fx(this.view.uniforms)
    this.view.actors.add(this.fx.mesh)
    this.input.onShoot = (power) => this.shoot(power)
    this.input.onKey = (code) => this.signal({ type: 'key', code })
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.canvas.addEventListener('webglcontextrestored', this.revive)
    this.resize()
  }

  private resize() {
    const box = this.canvas.parentElement!
    this.view.resize(Math.max(1, box.clientWidth), Math.max(1, box.clientHeight))
  }

  /** 下載共用的東西，開始畫 */
  async prepare() {
    const [physics, props] = await Promise.all([Physics.create(), loadProps()])
    this.physics = physics
    this.props = props
    const u = this.view.uniforms
    this.flag = new Flag(u, props)
    this.putter = new Putter(u, props)
    this.arrow = new Arrow()
    this.view.actors.add(this.flag.group, this.putter.mesh, this.arrow.mesh)
    this.input.attach(this.canvas)
    this.then = performance.now()
    this.frameId = requestAnimationFrame(this.loop)
  }

  /** 換地圖；同一張就什麼都不做。回傳換好了沒（中途又換別張是 false） */
  async show(map: MapId): Promise<boolean> {
    if (this.map === map && this.wanted === map) return true
    if (this.wanted === map && this.loading) return this.loading
    this.wanted = map
    const work = (async () => {
      const [file, done] = await Promise.all([loadCourse(map), this.view.load(map)])
      if (this.wanted !== map) return false
      // 同一張又從頭載入了一次：等新的那一次
      if (!done) return this.loading!
      this.physics.course(file)
      this.map = map
      const marks = this.view.world!.head.marks
      this.sounds.load(map, marks)
      const pad = marks.find((m) => m.kind === 'rocket')
      this.rocket = pad ? new Rocket(pad) : null
      this.beats.clear()
      this.opened = ''
      this.scene = { n: 0, time: 0 }
      this.stage()
      if (this.state) this.sync(this.state, this.viewAt)
      return true
    })()
    this.loading = work
    return work
  }

  /** 手機切去別的 App 太久，瀏覽器會把 3D 畫面收走；還回來的時候貼圖要重新放一次 */
  private readonly revive = () => {
    const map = this.wanted
    if (!map) return
    this.wanted = null
    this.show(map).catch((e: unknown) => console.error(e))
  }

  connect(act: Act) {
    this.act = act
  }

  /** 每個座位的顏色 */
  paint(colors: string[]) {
    this.colors = colors.map((c) => new Color(c))
    this.balls.forEach((b, i) => {
      ;(b.mesh.material.uniforms.paint.value as Color).copy(this.colors[i])
      ;(b.trail.mesh.material.uniforms.color.value as Color).copy(this.colors[i])
    })
  }

  // ── 伺服器送來的 ──
  sync(v: GolfView | null, viewAt: number) {
    const before = this.state
    this.state = v
    this.viewAt = viewAt
    if (!v) {
      if (before) this.leave()
      return
    }
    if (before && before.game !== v.game) {
      this.clock = new ClockSync()
      this.shift = Infinity
    }
    this.clock.seed(v.clock, viewAt)
    if (this.map !== v.options.map || this.wanted !== v.options.map) return
    if (this.physics.version !== v.version) {
      this.signal({ type: 'stale' })
      return
    }
    const key = `${v.game}:${v.hole}`
    if (this.opened !== key) this.open(v, key)
    if (before?.game === v.game && before.stage !== v.stage) this.turn(v)
    this.rebuild(v)
  }

  /** 換階段：開打、這一洞結束、整場結束 */
  private turn(v: GolfView) {
    if (v.stage === 'play') this.sounds.tune('start')
    else if (v.stage === 'end') this.sounds.tune('final', 0.5)
    else if (v.stage === 'hole' && v.you !== null && !v.seats[v.you].holed) this.sounds.tune('fail')
  }

  onPong(t: number, clock: number) {
    this.clock.pong(t, clock)
  }

  private open(v: GolfView, key: string) {
    this.opened = key
    this.physics.open(v.list[v.hole], v.seats.length, v.options.collide)
    this.mine = []
    this.picked = false
    this.pops.clear()
    this.makeBalls(v.seats.length)
    const head = this.view.world!.head.holes[v.list[v.hole]]
    this.focusSeat = v.you ?? 0
    this.rig.yaw = head.yaw
    this.rig.pitch = 0.36
    this.physics.position(this.focusSeat, this.spare.a)
    this.rig.jump(this.spare.a)
    if (v.stage === 'intro') this.rig.fly(head.guide.map((p) => new Vector3(...p)), this.spare.a, FLY - v.stageMs / 1000, (head.fly ?? []).map((p) => new Vector3(...p)))
    else this.rig.stop()
    // 反射：站在這一洞的中間拍一圈
    const mid = head.guide[Math.floor(head.guide.length / 2)] ?? head.tee
    this.view.capture(new Vector3(mid[0], mid[1] + 1.4, mid[2]), 16)
  }

  private makeBalls(n: number) {
    while (this.balls.length > n) {
      const b = this.balls.pop()!
      this.view.actors.remove(b.mesh, b.trail.mesh)
      b.dispose()
    }
    while (this.balls.length < n) {
      const i = this.balls.length
      const b = new BallView(this.view.uniforms, this.props.dimples, this.colors[i]?.clone() ?? new Color(1, 1, 1), i)
      this.view.actors.add(b.mesh, b.trail.mesh)
      this.balls.push(b)
    }
    for (const b of this.balls) {
      b.off.set(0, 0, 0)
      b.trail.clear()
      b.mesh.visible = false
    }
  }

  /** 從定案的狀態重新往前算到現在；跟畫面上差一點的慢慢補 */
  private rebuild(v: GolfView) {
    const p = this.physics
    const tick = this.tick(performance.now())
    const old = this.balls.map((_, i) => p.position(i, new Vector3()))
    const seen = this.balls.map((_, i) => p.phase(i))
    p.load(v.base.tick, v.base.balls)
    for (const s of v.shots) p.shot(...s)
    if (v.you !== null) {
      const ack = v.seats[v.you].ack
      this.mine = this.mine.filter((m) => m.id > ack)
      for (const m of this.mine) p.shot(...m.shot)
    }
    p.advance(Math.max(p.tick, Math.floor(tick)))
    const now = new Vector3()
    this.balls.forEach((b, i) => {
      p.position(i, now)
      const d = old[i].sub(now)
      const l = d.length()
      if (l < 1e-6) return
      if (l > 2.5 || seen[i] !== p.phase(i)) b.off.set(0, 0, 0)
      else b.off.add(d)
    })
    this.handle(p.events())
  }

  private leave() {
    this.opened = ''
    this.makeBalls(0)
    this.input.reset()
    this.rig.stop()
    this.stage()
  }

  // ── 打 ──
  private tick(now: number): number {
    const v = this.state
    if (!v) return 0
    const want = this.clock.now(now) - now
    const dt = Math.max(0, now - this.shiftAt)
    this.shiftAt = now
    if (Math.abs(want - this.shift) > 250) this.shift = want
    else this.shift += (want - this.shift) * (1 - Math.exp(-dt / 400))
    return ((now + this.shift - v.holeAt) * HZ) / 1000
  }

  /** 自己這一洞還能打（不管球停了沒） */
  private alive(v: GolfView): boolean {
    return v.stage === 'play' && v.you !== null && !v.seats[v.you].done && this.strokes(v) < v.maxStrokes && this.physics.playing(v.you)
  }

  /** 自己打了幾桿，連同伺服器還沒回的 */
  strokes(v: GolfView): number {
    return v.you === null ? 0 : v.seats[v.you].strokes + this.mine.length
  }

  private shoot(power: number) {
    const v = this.state
    if (!v || v.you === null || !this.alive(v) || !this.physics.ready(v.you)) return
    const shot: GolfShot = [this.physics.tick, v.you, this.rig.yaw, power]
    const id = this.nextId++
    this.mine.push({ id, shot })
    this.physics.shot(...shot)
    this.act({ type: 'shoot', id, tick: shot[0], yaw: shot[2], power })
    this.last = power
    save('golf:last', power)
    this.putter.hit()
    this.rig.punch(power * 12)
  }

  /** 換一個人看 */
  cycle(step: number) {
    const v = this.state
    if (!v || (v.you !== null && this.alive(v))) return
    const n = v.seats.length
    for (let k = 1; k <= n; k++) {
      const s = (((this.focusSeat + step * k) % n) + n) % n
      if (this.physics.playing(s)) {
        this.focusSeat = s
        this.picked = true
        this.signal({ type: 'focus', seat: s })
        return
      }
    }
  }

  skip() {
    this.rig.skip()
  }

  /** 這張地圖每一洞的名字 */
  holeNames(): string[] {
    return this.view.world?.head.holes.map((h) => h.name) ?? []
  }

  /** 誰在操作：`hands` 可以打球、`keep` 游標可以繼續鎖著、`free` 不鎖游標 */
  hold(hands: boolean, keep: boolean, free: boolean) {
    this.input.active = hands
    this.input.free = free
    if (!hands) this.input.reset()
    if (!keep) this.input.unlock()
  }

  setSensitivity(v: number) {
    this.input.sensitivity = v
  }

  setQuality(q: QualitySetting) {
    this.setting = q
    save('golf:quality', q)
    this.view.setQuality(q === 'auto' ? guessQuality(this.view.renderer.getContext()) : q)
    this.frames = { sum: 0, count: 0 }
    if (this.map) this.recapture()
  }

  private recapture() {
    const v = this.state
    const holes = this.view.world?.head.holes
    if (!holes) return
    const mid = new Vector3()
    if (v && this.opened) {
      const head = holes[v.list[v.hole]]
      mid.set(...(head.guide[Math.floor(head.guide.length / 2)] ?? head.tee)).setY(mid.y + 1.4)
    } else {
      const [from, to] = this.shot()
      mid.set(...from).lerp(new Vector3(...to), 0.6)
    }
    this.view.capture(mid, 16)
  }

  // ── 發生的事 ──
  private handle(events: GolfEvent[]) {
    const v = this.state
    if (!v) return
    const now = this.view.uniforms.time.value
    const at = new Vector3()
    for (const e of events) {
      at.set(e.x, e.y, e.z)
      const me = e.seat === v.you
      const color = this.colors[e.seat] ?? new Color(1, 1, 1)
      this.sounds.event(e, at, me)
      switch (e.what) {
        case What.Shot:
          this.fx.burst(Look.Puff, at.clone().add(new Vector3(0, -RADIUS * 0.6, 0)), 5 + Math.round(e.force * 0.6), { up: 0.4, out: 0.8, size: 0.16, life: 0.5, color: this.dust(this.physics.on(e.seat)), alpha: 0.5, fall: 0.3 }, now)
          break
        case What.Hit:
          if (e.force > 1.4) this.fx.burst(Look.Puff, at, Math.min(9, 2 + Math.round(e.force)), { up: 0.5, out: 0.7, size: 0.13, life: 0.45, color: this.dust(e.other), alpha: 0.55, fall: 0.6 }, now)
          if (e.force > 2.5) this.fx.burst(Look.Drop, at, Math.min(12, Math.round(e.force * 1.3)), { up: 1.6, out: 1.4, size: 0.035, life: 0.6, color: this.dust(e.other), alpha: 0.95, fall: 9 }, now)
          if (me && e.force > 4) this.rig.punch(e.force * 0.3)
          for (const m of this.view.world!.head.marks) {
            if (m.kind === 'bell' && e.force > 0.6 && at.distanceTo(this.spare.b.set(...m.at)) < (m.size ?? 1)) this.sounds.extra('bell', Math.min(1, 0.35 + e.force / 9), at)
          }
          break
        case What.Kick:
          this.fx.burst(Look.Star, at, 6, { up: 0.8, out: 1.6, size: 0.35, life: 0.35, color: new Color(1, 0.86, 0.45), fall: 0 }, now)
          if (e.other === Mat.Key) this.chime(at, me)
          break
        case What.Enter:
          if (this.rocket && e.other === 0 && v.list[v.hole] === this.rocket.hole) this.sounds.extra('launch', 1, at)
          break
        case What.Cup: {
          const top = at.clone().setY(at.y + 0.3)
          const many = v.seats[e.seat].strokes + (me ? this.mine.length : 0) <= 1 ? 90 : 46
          this.fx.burst(Look.Paper, top, many, { up: 4.2, out: 1.5, size: 0.1, life: 2.1, color: [color, new Color(1, 0.98, 0.92), new Color(0.98, 0.72, 0.2), color], fall: 4.2 }, now)
          this.fx.burst(Look.Star, top, 7, { up: 1.5, out: 1.2, size: 0.4, life: 0.6, color: new Color(1, 0.92, 0.6), fall: 0 }, now)
          this.signal({ type: 'cup', seat: e.seat })
          if (me) {
            const n = Math.max(1, this.strokes(v))
            this.sounds.tune(n === 1 ? 'ace' : n <= v.pars[v.hole] ? 'win' : 'done', 0.45)
          }
          break
        }
        case What.Splash:
          this.fx.burst(Look.Drop, at, 26, { up: 3.4, out: 1.5, size: 0.075, life: 0.8, color: new Color(0.75, 0.93, 1), alpha: 0.9, fall: 9.8, spread: 0.12 }, now)
          this.fx.burst(Look.Puff, at, 7, { up: 0.9, out: 0.9, size: 0.32, life: 0.6, color: new Color(0.88, 0.97, 1), alpha: 0.6, fall: 1.5 }, now)
          this.fx.add(Look.Ring, at.clone().setY(at.y + 0.03), new Vector3(), 1.1, 0.9, new Color(0.9, 1, 1), 0.7, 0, now)
          this.fx.add(Look.Ring, at.clone().setY(at.y + 0.03), new Vector3(), 0.7, 1.3, new Color(0.9, 1, 1), 0.5, 0, now)
          break
        case What.Back:
          this.pops.set(e.seat, now)
          this.balls[e.seat]?.trail.clear()
          this.fx.burst(Look.Puff, at, 8, { up: 0.5, out: 0.7, size: 0.2, life: 0.45, color: new Color(0.95, 0.97, 1), alpha: 0.6, fall: 0 }, now)
          break
        case What.Leave:
          this.physics.velocity(e.seat, this.spare.b)
          if (me) this.rig.punch(Math.min(9, this.spare.b.length() * 1.6))
          // 慢慢滾出來的不用冒煙
          if (this.spare.b.length() > 4) this.erupt(at, this.spare.b.clone(), now)
          break
        case What.Clack:
          this.fx.burst(Look.Star, at, 3, { up: 0.5, out: 0.7, size: 0.22, life: 0.25, color: new Color(1, 1, 0.9), fall: 0 }, now)
          break
      }
    }
  }

  /** 跳到木琴上：最近的那一格響一聲 */
  private chime(at: Vector3, me: boolean) {
    let best = 2
    let step = 0
    for (const m of this.view.world!.head.marks) {
      const far = m.kind === 'note' ? Math.hypot(at.x - m.at[0], at.z - m.at[2]) : 99
      // 琴鍵很寬：只看沿著球道的那個方向
      const along = m.kind === 'note' ? Math.abs(at.x - m.at[0]) : 99
      if (far < 4 && along < best) [best, step] = [along, m.size ?? 0]
    }
    this.sounds.note(step, me ? 0.95 : 0.55, at)
  }

  /** 球從機關裡射出來：大砲開火、水柱，其他的冒一團煙 */
  private erupt(at: Vector3, way: Vector3, now: number) {
    const near = this.view.world!.head.marks.find((m) => (m.kind === 'cannon' || m.kind === 'spout') && at.distanceTo(this.spare.b.set(...m.at)) < 2.4)
    if (near?.kind === 'cannon') {
      const push = way.clone().normalize()
      this.fx.burst(Look.Star, at, 5, { up: 0.6, out: 0.8, size: 1.5, life: 0.16, color: new Color(1, 0.72, 0.3), fall: 0, way: push }, now)
      this.fx.burst(Look.Puff, at, 26, { up: 0.5, out: 1.2, size: 0.95, life: 1.3, color: [new Color(0.93, 0.92, 0.9), new Color(0.72, 0.71, 0.7)], alpha: 0.85, fall: -0.35, way: push.clone().multiplyScalar(7), spread: 0.3 }, now)
      this.fx.burst(Look.Smoke, at, 8, { up: 0.5, out: 0.4, size: 1.3, life: 3.2, color: new Color(0.86, 0.86, 0.86), alpha: 0.4, fall: -0.05, way: push }, now)
      this.sounds.extra('boom', 1, at)
      return
    }
    if (near?.kind === 'spout') {
      this.gush = { at: at.clone(), size: near.size ?? 1, until: now + 0.65 }
      this.sounds.extra('spout', 1, at)
      return
    }
    this.fx.burst(Look.Puff, at, 14, { up: 0.6, out: 0.7, size: 0.36, life: 0.8, color: new Color(0.85, 0.85, 0.86), alpha: 0.8, fall: -0.3, way: way.multiplyScalar(0.35) }, now)
  }

  /** 噴一股水：往上衝、散開、掉下來 */
  private spout(at: Vector3, size: number, many: number, now: number) {
    const white = new Color(0.92, 0.98, 1)
    this.fx.burst(Look.Drop, at, many, { up: 6.6 * size ** 0.5, out: 0.9 * size, size: 0.045 * size, life: 1.25, color: [white, new Color(0.7, 0.92, 1)], alpha: 0.95, fall: 9.8, spread: 0.2 * size }, now)
    this.fx.burst(Look.Puff, at, Math.ceil(many / 3), { up: 9 * size ** 0.5, out: 0.6 * size, size: 0.36 * size, life: 0.95, color: white, alpha: 0.5, fall: 3, spread: 0.2 * size }, now)
  }

  /** 撞到、揚起來的粉塵顏色 */
  private dust(mat: number): Color {
    if (mat === Mat.Wood || mat === Mat.Rail) return new Color(0.78, 0.62, 0.44)
    if (mat === Mat.Rough) return new Color(0.92, 0.82, 0.6)
    if (this.map === 'frost') return new Color(0.94, 0.97, 1)
    if (mat === Mat.Turf) return new Color(0.62, 0.78, 0.5)
    return new Color(0.8, 0.78, 0.74)
  }

  // ── 每一格 ──
  private readonly loop = (now: number) => {
    this.frameId = requestAnimationFrame(this.loop)
    const dt = Math.min(0.1, (now - this.then) / 1000)
    this.then = now
    if (!this.map) return
    this.measure(dt)
    const v = this.state
    if (v && this.opened) this.play(v, now, dt)
    else this.backdrop(now, dt)
  }

  /** 太慢就降一級畫質 */
  private measure(dt: number) {
    if (this.setting !== 'auto' || document.hidden) return
    this.frames.sum += dt
    // 看 150 格；非常慢的裝置五秒就決定，不用等那麼久
    if (++this.frames.count < 150 && this.frames.sum < 5) return
    const average = this.frames.sum / this.frames.count
    this.frames = { sum: 0, count: 0 }
    if (average > 0.027 && this.view.quality !== 'low') {
      this.view.setQuality(this.view.quality === 'high' ? 'medium' : 'low')
      this.recapture()
    }
  }

  private play(v: GolfView, now: number, dt: number) {
    const p = this.physics
    const at = this.tick(now)
    const tick = Math.max(p.tick, Math.floor(at))
    const part = Math.min(1, Math.max(0, at - tick)) / HZ
    p.advance(tick)
    this.handle(p.events())
    const time = now / 1000

    // 機關：全部的洞都會動，遠遠看得到
    const rocket = this.rocket
    for (const m of this.view.movers.children) {
      if (p.pose(m.userData.hole, m.userData.index, at, m.matrix)) m.matrixWorldNeedsUpdate = true
      if (rocket && m.userData.hole === rocket.hole && m.userData.index === rocket.mover) rocket.update(this.passenger(v, part), m.matrix, this.fx, time, dt)
    }
    this.beat(at / HZ)

    const me = v.you
    const alive = this.alive(v)
    const mineNow = alive ? me : null
    // 自己打完了：看別人；沒有手動換過就跟著最近在動的
    if (mineNow !== null) this.focusSeat = mineNow
    else if (!p.playing(this.focusSeat) && !this.picked) {
      const next = v.seats.findIndex((_, s) => p.playing(s))
      if (next >= 0 && (me === null || p.phase(me) !== Phase.Cup || p.timer(me) > 0 || this.cupped() > 1.6)) {
        this.focusSeat = next
        this.signal({ type: 'focus', seat: next })
      }
    }

    const u = this.view.uniforms
    const { a, b: up, c: vel } = this.spare
    const tags: HudFrame['tags'] = []
    const cup = this.view.world!.head.holes[v.list[v.hole]].cup
    let near = 99
    this.balls.forEach((ball, i) => {
      const phase = p.phase(i)
      p.position(i, a)
      p.velocity(i, vel)
      p.up(i, up)
      const moving = phase === Phase.Live || phase === Phase.Ride || phase === Phase.Out || phase === Phase.Sunk
      if (moving) a.addScaledVector(vel, part)
      ball.off.multiplyScalar(Math.exp(-dt * 11))
      a.add(ball.off)
      let scale = 1
      let shown = phase !== Phase.Gone && !(phase === Phase.Tee && i !== me)
      if (phase === Phase.Cup) {
        // 掉進杯底，停一下再收走
        ball.fade += dt
        a.y = Math.max(cup[1] - 0.32, a.y - ball.fade * ball.fade * 5)
        a.x += (cup[0] - a.x) * Math.min(1, ball.fade * 3)
        a.z += (cup[2] - a.z) * Math.min(1, ball.fade * 3)
        scale = 1 - Math.max(0, ball.fade - 1.4) * 3
        shown &&= scale > 0
      } else ball.fade = 0
      if (phase === Phase.Sunk) scale = Math.max(0, 1 - p.timer(i) / 120)
      if (phase === Phase.Out) scale = Math.max(0, Math.min(1, (112 - p.timer(i)) / 30))
      const pop = this.pops.get(i)
      if (pop !== undefined) {
        const t = (time - pop) / 0.28
        if (t >= 1) this.pops.delete(i)
        else scale *= 1 - (1 - t) ** 2 * Math.cos(t * 6)
      }
      ball.mesh.visible = shown && scale > 0.01
      ball.roll(vel, up, p.on(i) !== Mat.Air, moving ? dt : 0)
      ball.place(a, scale)
      this.view.world!.probe(a, ball.light)
      ball.lit()
      ball.trail.update(moving && phase !== Phase.Sunk ? a : null, vel.length(), time)
      // 不會互撞的時候，疊在自己的球上的別人變半透明
      const mine = me !== null && i !== me ? this.balls[me] : null
      ball.mesh.material.uniforms.ghost.value = mine && !v.options.collide ? Math.max(0, 0.7 - mine.at.distanceTo(a) * 1.6) : 0
      u.balls.value[i].set(a.x, a.y, a.z, ball.mesh.visible ? RADIUS * scale : 0)
      const c = this.colors[i]
      if (c) u.ballTint.value[i].set(c.r, c.g, c.b)
      if (shown && phase < Phase.Cup) near = Math.min(near, Math.hypot(a.x - cup[0], a.z - cup[2]))
      if (shown && i !== me && phase !== Phase.Cup) this.tag(i, a, tags)
    })
    for (let i = this.balls.length; i < 8; i++) u.balls.value[i].w = 0

    // 視角
    const ball = this.balls[this.focusSeat]
    const canShoot = mineNow !== null && p.ready(mineNow) && !this.rig.flying
    this.input.ready = canShoot
    const look = { x: 0, y: 0, zoom: 1 }
    this.input.read(dt, look)
    this.rig.look(look.x, look.y)
    this.rig.zoom(look.zoom)
    const power = canShoot ? this.input.power : null
    if (ball) {
      // 在地底下、鯨魚肚子裡：鏡頭在上面跟著走
      const under = this.view.mood.above === true && p.phase(this.focusSeat) === Phase.Ride
      const target = this.under.copy(ball.at)
      if (under) {
        const k = p.ray(a.copy(ball.at).setY(ball.at.y + 14), ball.at)
        if (k < 0.96) target.y += 14 * (1 - k)
      }
      // 坐在火箭裡：退遠一點看整枝火箭，也不管牆
      const aboard = rocket !== null && this.inRocket(v, this.focusSeat) && rocket.carries(this.rider)
      const slow = p.phase(this.focusSeat) <= Phase.Live && p.velocity(this.focusSeat, vel).length() < 2.5
      this.rig.update(this.view.camera, target, dt, power ?? 0, aboard ? () => 2 : (x, y) => p.ray(x, y), under, aboard ? 2.7 : 1, slow)
      u.focus.value.set(ball.at.x, ball.at.y, ball.at.z, this.rig.flying || under || aboard ? 0 : 0.42)
      u.wall.value = this.rig.wall
      const my = me === null ? null : this.balls[me]
      if (my) {
        const color = this.colors[me!]
        this.arrow.update(my.at, this.rig.yaw, power, this.last, canShoot, color, this.ground, dt)
        this.putter.update(my.at, this.rig.yaw, power, canShoot, my.light, dt)
      }
      // 玩具房的彈珠軌道：最後一段是照著軌道走的，聲音還是在木頭上滾
      const slide = rocket !== null && p.phase(this.focusSeat) === Phase.Ride && !aboard
      this.sounds.roll(p.phase(this.focusSeat) === Phase.Live || slide ? p.velocity(this.focusSeat, vel).length() : 0, slide ? Mat.Wood : p.on(this.focusSeat))
    }
    this.flag.group.visible = true
    this.view.world!.probe(a.set(...cup), LIGHT)
    this.flag.light(LIGHT)
    this.flag.update(a.set(...cup), near, dt)
    this.drift(time)
    this.sounds.listen(this.view.camera)
    this.countdown(v, now)
    this.view.render(time, ball ? ball.at : a, 8)

    this.draw({
      power,
      last: this.last,
      ready: canShoot,
      rolling: mineNow !== null && !p.ready(mineNow),
      tags,
      far: mineNow !== null && ball ? Math.hypot(ball.at.x - cup[0], ball.at.z - cup[2]) : null,
      flying: this.rig.flying,
    })
  }

  /** 最後十秒：一秒響一下 */
  private countdown(v: GolfView, now: number) {
    const left = v.endsIn === null || !this.alive(v) ? 99 : Math.ceil((v.endsIn - (now - this.viewAt)) / 1000)
    if (left < this.left && left <= 10 && left > 0) this.sounds.tick()
    this.left = left
  }

  /** 自己進洞之後過了幾秒 */
  private cupped(): number {
    const me = this.state?.you
    return me === null || me === undefined ? 9 : (this.balls[me]?.fade ?? 9)
  }

  private readonly ground = (x: number, z: number, y: number): number => {
    const { b, c } = this.spare
    const k = this.physics.ray(b.set(x, y + 0.55, z), c.set(x, y - 1.4, z))
    return k <= 1 ? y + 0.55 - k * 1.95 : y
  }

  private tag(seat: number, at: Vector3, out: HudFrame['tags']) {
    const cam = this.view.camera
    const q = this.spare.b.copy(at).setY(at.y + 0.26).project(cam)
    if (q.z > 1 || Math.abs(q.x) > 1.1 || Math.abs(q.y) > 1.1) return
    const far = cam.position.distanceTo(at)
    const box = this.canvas
    out.push({ seat, x: (q.x * 0.5 + 0.5) * box.clientWidth, y: (0.5 - q.y * 0.5) * box.clientHeight, show: Math.max(0, Math.min(1, (26 - far) / 8)) * (this.rig.flying ? 0 : 1) })
  }

  /** 這個人的球在火箭裡（從坐進去到落在書架上） */
  private inRocket(v: GolfView, seat: number): boolean {
    return this.rocket !== null && v.list[v.hole] === this.rocket.hole && this.physics.phase(seat) === Phase.Ride && this.physics.zone(seat) === 0
  }

  /** 火箭要載誰：正在看的那一個優先 */
  private passenger(v: GolfView, part: number): Rider | null {
    const seats = [this.focusSeat, ...v.seats.keys()]
    const seat = seats.find((s) => this.inRocket(v, s))
    if (seat === undefined) return null
    this.physics.velocity(seat, this.rider.vel)
    this.physics.position(seat, this.rider.at).addScaledVector(this.rider.vel, part)
    return this.rider
  }

  /** 跟著機關跑的小火車換位置；時間到就響一下（汽笛、撥桿）。`t` 是這一洞的第幾秒 */
  private beat(t: number) {
    for (const m of this.view.world!.head.marks) {
      if (m.kind === 'train') {
        const mover = this.view.movers.children.find((o) => o.userData.hole === m.hole && o.userData.index === m.mover)
        if (mover) {
          m.home ??= [...m.at]
          this.spare.a.set(...m.home).applyMatrix4(mover.matrix).toArray(m.at)
        }
      }
      if (!m.beat) continue
      const [name, every, phase, gain] = m.beat
      const n = Math.floor(t / every + phase)
      if (n !== this.beats.get(m)) {
        if (this.beats.has(m)) this.sounds.extra(name, gain, this.spare.a.set(...m.at))
        this.beats.set(m, n)
      }
    }
  }

  /** 煙囪的煙；鯨魚每隔幾秒自己噴一點水 */
  private drift(time: number) {
    if (this.gush) {
      this.spout(this.gush.at, this.gush.size, 6, time)
      if (time > this.gush.until) this.gush = null
    }
    if (time - this.smoke < 0.28) return
    this.smoke = time
    const { a, b } = this.spare
    for (const m of this.view.world!.head.marks) {
      if (m.kind === 'spout' && !this.gush && time % 5 < 0.6 && a.set(...m.at).distanceToSquared(this.view.camera.position) < 60 * 60) this.spout(a, (m.size ?? 1) * 0.6, 7, time)
      if (m.kind !== 'smoke') continue
      a.set(...m.at)
      if (a.distanceToSquared(this.view.camera.position) > 60 * 60 || Math.random() < 0.3) continue
      b.set(0.28 + Math.random() * 0.16, 0.62 + Math.random() * 0.2, 0.1 + Math.random() * 0.1)
      this.fx.add(Look.Smoke, a, b, 0.62, 4.6, new Color(0.86, 0.88, 0.93), 0.34, -0.03, time)
    }
  }

  // ── 大廳的背景 ──
  private stage() {
    for (const w of this.view.uniforms.balls.value) w.w = 0
    this.view.uniforms.focus.value.w = 0
    if (this.putter) this.putter.mesh.visible = this.arrow.mesh.visible = false
    if (this.map) this.recapture()
  }

  private shot() {
    const { shots } = this.view.mood
    return shots[this.scene.n % shots.length]
  }

  private backdrop(now: number, dt: number) {
    const holes = this.view.world!.head.holes
    const s = this.scene
    s.time += dt
    if (s.time > SCENE) {
      s.time = 0
      s.n++
      this.recapture()
    }
    const time = now / 1000
    for (const m of this.view.movers.children) {
      if (this.physics.pose(m.userData.hole, m.userData.index, time * HZ, m.matrix)) m.matrixWorldNeedsUpdate = true
    }
    const shot = this.shot()
    const wide = this.canvas.clientWidth
    this.rig.gaze(this.view.camera, shot, s.time / SCENE, wide < 700 ? 0 : MENU / wide)
    // 旗子插在離畫面中間最近的洞
    const { a, b } = this.spare
    a.set(...shot[1])
    const far = (h: (typeof holes)[number]) => b.set(...h.cup).distanceTo(a)
    const h = holes.reduce((x, y) => (far(y) < far(x) ? y : x))
    this.flag.update(b.set(...h.cup), 9, dt)
    this.view.world!.probe(this.spare.b, LIGHT)
    this.flag.light(LIGHT)
    this.drift(time)
    this.sounds.listen(this.view.camera)
    this.sounds.roll(0, Mat.Air)
    // 換鏡頭時淡出再淡入
    this.view.grade.fade.value = Math.min(1, s.time / 0.7, (SCENE - s.time) / 0.5)
    this.view.render(time, a, 12)
    this.view.grade.fade.value = 1
  }

  dispose() {
    cancelAnimationFrame(this.frameId)
    this.wanted = null
    this.canvas.removeEventListener('webglcontextrestored', this.revive)
    this.observer.disconnect()
    this.input.detach()
    this.sounds.dispose()
    this.makeBalls(0)
    this.flag?.dispose()
    this.putter?.dispose()
    this.arrow?.dispose()
    this.fx.dispose()
    this.view.dispose()
    this.canvas.remove()
  }
}
