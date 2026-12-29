// 遊戲的主迴圈：對時、算物理、修正、鏡頭、特效。畫面上的字和按鈕在 `Hud.tsx`、`index.tsx`。
//
// 伺服器每次送來的是「一小段時間以前、已經定案」的球，加上那之後的每一桿；這裡用同一份物理往前算到現在。
// 自己打的那一桿不等伺服器，馬上就動；伺服器沒收下（例如球剛好被撞走）再修正回來。
import { Color, Matrix4, Vector3 } from 'three'
import { ClockSync } from '../shared/clock'
import { load as recall, save } from '../shared/storage'
import { guessQuality } from '../raid/gpu'
import { loadCourse, prefetch, type Light, type Mark } from './assets'
import { Arrow, BallView, Flag, loadProps, Putter, type Props } from './balls'
import { Rig } from './camera'
import { Fx, Look } from './fx'
import { Input } from './input'
import { placeOf, worldOf } from './maps'
import { HZ, Mat, Phase, Physics, RADIUS, What, type GolfEvent } from './physics'
import { Reactions } from './react'
import { Sounds } from './sounds'
import { Carp, Fireworks, Rocket, type Rider } from './toys'
import { FRONT, type GolfParty, type GolfShot, type GolfView, type WorldId } from './types'
import { View, type Quality } from './view'

export type QualitySetting = 'auto' | Quality

/** 開場從洞口飛回發球點幾秒，飛完再過幾秒開打（加起來是後端的 INTRO_TIME） */
const FLY = 3.6
const PAUSE = 0.6
/** 大廳背景的每一個鏡頭幾秒 */
const SCENE = 10
/** 最後一洞的煙火：球掉進去幾秒後抬頭看、成績表等幾毫秒再出來 */
const LOOK_UP = 0.4
const FINALE = 4600
/** 大廳左邊的選單多寬（像素，見 minigolf.css 的 .gf-side） */
const MENU = 450

export type Signal =
  /** 有人進洞 */
  | { type: 'cup'; seat: number }
  /** 自己的球飛出球道（null）或掉進水裡、岩漿裡，等一下會放回原位 */
  | { type: 'lost'; into: string | null }
  /** 物理跟伺服器不同版：要重新整理 */
  | { type: 'stale' }
  /** 觀戰的對象換了 */
  | { type: 'focus'; seat: number }
  | { type: 'key'; code: string }
  /** 最後一洞的煙火開始了：成績表等幾毫秒再出來 */
  | { type: 'show'; ms: number }
  /** 機關有反應：畫面上說一句。`seat` 是誰做的（前面加上名字），沒有就直接說 */
  | { type: 'say'; text: string; good: boolean; seat?: number }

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
const TINT = new Color()
const SMOKE = new Color(0.86, 0.88, 0.93)
const PARTY = ['#e2566a', '#4f86a0', '#e8b23c', '#6fae5f', '#b06fae', '#fff6e4'].map((c) => new Color(c))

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
  private map: WorldId | null = null
  private wanted: WorldId | null = null
  private loading: Promise<boolean> | null = null
  private state: GolfView | null = null
  private viewAt = 0
  /** 物理開的是哪一局的哪一洞 */
  private opened = ''
  /** 剛走進後半場：先看風景，再飛回發球點 */
  private strolling = false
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
  /** 正在看的人打完了：什麼時候打完的（多看一下再換人） */
  private over = { seat: -1, at: 0 }
  private scene = { n: 0, time: 0 }
  private then = 0
  private frameId = 0
  private frames = { sum: 0, count: 0 }
  private setting: QualitySetting
  private smoke = 0
  /** 機關的時鐘走到第幾秒 */
  private second = 0
  /** 正在噴的水柱 */
  private gush: { at: Vector3; size: number; until: number } | null = null
  /** 正在爆發的火山 */
  private blast: { kind: 'crater' | 'party'; at: Vector3; size: number; hole: number; since: number; until: number } | null = null
  /** 會載著球走的東西：火箭、鯉魚 */
  private rocket: Rocket | Carp | null = null
  private fireworks: Fireworks | null = null
  /** 碰到會有反應的東西 */
  private react: Reactions | null = null
  /** 最後一洞進洞之後，鏡頭要轉去看哪個方向的煙火 */
  private finale: number | null = null
  private rider: Rider = { at: new Vector3(), vel: new Vector3() }
  /** 固定拍子的聲音各響到第幾下 */
  private beats = new Map<Mark, number>()
  /** 哪一顆球正在哪個線圈裡面：衝過去只響一次 */
  private readonly passed = new Set<number>()
  /** 這一洞剩幾秒 */
  private left = 99
  private spare = { a: new Vector3(), b: new Vector3(), c: new Vector3(), m: new Matrix4() }
  private under = new Vector3()
  /** 每顆球底下的地多高（最後一次看到的） */
  private floors: number[] = []
  /** 每顆球多快；看不到的是 -1 */
  private readonly speeds: number[] = []
  /** 每顆球：0 還在地圖裡、1 飛出去了、2 掉到地面或海面以下了 */
  private away: number[] = []
  /** 鏡頭看著的地方：跟著的球，掉進洞、沉到水裡、飛出地圖之後停在原來的地方 */
  private seen = new Vector3()
  private seenSeat = -1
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

  /** 換場景；同一個就什麼都不做。回傳換好了沒（中途又換別的是 false） */
  async show(map: WorldId): Promise<boolean> {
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
      this.sounds.load(map, placeOf(map).map, marks)
      const pad = marks.find((m) => m.kind === 'rocket' || m.kind === 'carp')
      this.rocket = pad ? (pad.kind === 'rocket' ? new Rocket(pad) : new Carp(pad)) : null
      this.fireworks = marks.some((m) => m.kind === 'firework') ? new Fireworks(marks) : null
      this.react?.dispose()
      this.react = new Reactions({
        view: this.view,
        fx: this.fx,
        sounds: this.sounds,
        physics: this.physics,
        fireworks: this.fireworks,
        punch: (force) => this.rig.punch(force),
        say: (text, good = false, seat) => this.signal({ type: 'say', text, good, seat }),
      })
      this.beats.clear()
      this.passed.clear()
      this.blast = this.gush = null
      this.opened = ''
      this.scene = { n: 0, time: 0 }
      this.makeBalls(0)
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
    const world = this.place(v)
    if (this.map !== world || this.wanted !== world) return
    if (this.physics.version !== v.version) {
      this.signal({ type: 'stale' })
      return
    }
    if (v.stage === 'play') {
      const next = v.list.slice(v.hole + 1).map((h) => worldOf(v.options.map, h)).find((w) => w !== world)
      if (next) prefetch(next, (head) => void this.view.warm(next, head, true))
    }
    const key = this.key(v)
    this.strolling = this.opened !== key && v.stage === 'intro' && this.until(v) > FLY + PAUSE + 0.1
    if (this.strolling) return
    if (this.opened !== key) this.open(v, key)
    if (before?.game === v.game && before.stage !== v.stage) this.turn(v)
    this.rebuild(v)
  }

  private key(v: GolfView): string {
    return `${v.game}:${v.hole}`
  }

  /** 這一洞在哪個場景 */
  private place(v: GolfView): WorldId {
    return worldOf(v.options.map, v.list[v.hole])
  }

  /** 這一洞是那個場景的第幾洞 */
  private index(v: GolfView): number {
    return v.list[v.hole] % FRONT
  }

  /** 再幾秒開打 */
  private until(v: GolfView): number {
    return (v.holeAt - this.clock.now()) / 1000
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
    this.physics.open(this.index(v), v.seats.length, v.options.collide)
    this.mine = []
    this.over.seat = -1
    this.pops.clear()
    this.away = []
    this.react?.open()
    this.makeBalls(v.seats.length)
    const head = this.view.world!.head.holes[this.index(v)]
    this.focusSeat = v.you ?? 0
    this.finale = null
    this.rig.yaw = head.yaw
    this.rig.pitch = head.pitch ?? 0.36
    this.physics.position(this.focusSeat, this.spare.a)
    this.rig.jump(this.spare.a)
    if (v.stage === 'intro') this.rig.fly(head.guide.map((p) => new Vector3(...p)), this.spare.a, this.until(v) - PAUSE, (head.fly ?? []).map((p) => new Vector3(...p)))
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
    p.load(v.base)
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
    this.physics.close()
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
        this.signal({ type: 'focus', seat: s })
        return
      }
    }
  }

  skip() {
    this.rig.skip()
  }

  /** 這個場景每一洞的名字、怎麼玩 */
  holes(): { name: string; tip?: string }[] {
    return this.view.world?.head.holes.map(({ name, tip }) => ({ name, tip })) ?? []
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
      const head = holes[this.index(v)]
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
          this.react?.shot(e.seat, at, e.force, now)
          this.fx.burst(Look.Puff, at.clone().add(new Vector3(0, -RADIUS * 0.6, 0)), 5 + Math.round(e.force * 0.6), { up: 0.4, out: 0.8, size: 0.16, life: 0.5, color: this.dust(this.physics.on(e.seat)), alpha: 0.5, fall: 0.3 }, now)
          break
        case What.Hit:
          this.react?.hit(at, e.force, now)
          if (e.force > 1.4) this.fx.burst(Look.Puff, at, Math.min(9, 2 + Math.round(e.force)), { up: 0.5, out: 0.7, size: 0.13, life: 0.45, color: this.dust(e.other), alpha: 0.55, fall: 0.6 }, now)
          if (e.force > 2.5) this.fx.burst(Look.Drop, at, Math.min(12, Math.round(e.force * 1.3)), { up: 1.6, out: 1.4, size: 0.035, life: 0.6, color: this.dust(e.other), alpha: 0.95, fall: 9 }, now)
          if (me && e.force > 4) this.rig.punch(e.force * 0.3)
          for (const m of this.view.world!.head.marks) {
            if (m.kind === 'bell' && e.force > 0.6 && at.distanceTo(this.spare.b.set(...m.at)) < (m.size ?? 1)) this.sounds.extra('bell', Math.min(1, 0.35 + e.force / 9), at)
          }
          break
        case What.Kick:
          if (this.react?.kick(e, at, me, now)) break
          this.fx.burst(Look.Star, at, 6, { up: 0.8, out: 1.6, size: 0.35, life: 0.35, color: new Color(1, 0.86, 0.45), fall: 0 }, now)
          if (e.other === Mat.Key) this.chime(at, me)
          break
        case What.Enter:
          if (this.rocket && e.other === this.rocket.zone && this.index(v) === this.rocket.hole && this.rocket.sound) this.sounds.extra(this.rocket.sound, 1, at)
          for (const m of this.view.world!.head.marks) {
            if (m.kind === 'pipe' && at.distanceTo(this.spare.b.set(...m.at)) < 0.5) this.sounds.note(m.size ?? 0, me ? 1 : 0.6, at)
          }
          if (this.view.mood.warp) this.warp(at, this.view.mood.warp, now)
          break
        case What.Cup: {
          const top = at.clone().setY(at.y + 0.3)
          const many = v.seats[e.seat].strokes + (me ? this.mine.length : 0) <= 1 ? 90 : 46
          this.fx.burst(Look.Paper, top, many, { up: 4.2, out: 1.5, size: 0.1, life: 2.1, color: [color, new Color(1, 0.98, 0.92), new Color(0.98, 0.72, 0.2), color], fall: 4.2 }, now)
          this.fx.burst(Look.Star, top, 7, { up: 1.5, out: 1.2, size: 0.4, life: 0.6, color: new Color(1, 0.92, 0.6), fall: 0 }, now)
          this.signal({ type: 'cup', seat: e.seat })
          for (const m of this.view.world!.head.marks) {
            if ((m.kind !== 'crater' && m.kind !== 'party') || m.hole !== this.index(v)) continue
            const party = m.kind === 'party'
            this.blast = { kind: m.kind, at: new Vector3(...m.at), size: m.size ?? 5, hole: m.hole, since: now, until: now + (party ? 5 : 2.8) }
            this.sounds.extra(party ? 'party' : 'boom', 1, at)
            this.rig.punch(party ? 3 : 7)
            if (party) {
              this.wish(m.hole, now)
              // 看著的那顆球進洞：抬頭看，正前方放最多
              const mine = e.seat === this.focusSeat
              if (this.fireworks) {
                const way = this.fireworks.face(at, this.rig.yaw)
                if (mine) this.finale = way
                this.fireworks.salute(now, mine)
                this.signal({ type: 'show', ms: FINALE })
              }
            }
          }
          this.react?.cup(this.index(v), me)
          if (me) {
            const n = Math.max(1, this.strokes(v))
            this.sounds.tune(n === 1 ? 'ace' : n <= v.pars[v.hole] ? 'win' : 'done', 0.45)
          }
          break
        }
        case What.Out:
          if (me && !this.react?.lost(at, this.index(v))) this.signal({ type: 'lost', into: this.view.mood.beyond ?? null })
          break
        case What.Splash:
          if (me && !this.react?.lost(at, this.index(v))) this.signal({ type: 'lost', into: this.view.mood.pool?.name ?? '水' })
          this.splash(at, now)
          break
        case What.Back:
          this.pops.set(e.seat, now)
          this.balls[e.seat]?.trail.clear()
          this.fx.burst(Look.Puff, at, 8, { up: 0.5, out: 0.7, size: 0.2, life: 0.45, color: new Color(0.95, 0.97, 1), alpha: 0.6, fall: 0 }, now)
          break
        case What.Leave:
          this.physics.velocity(e.seat, this.spare.b)
          if (me) this.rig.punch(Math.min(9, this.spare.b.length() * 1.6))
          // 星門只閃光；水管、大砲會冒煙，慢慢滾出來的不用
          if (this.view.mood.warp) this.warp(at, this.view.mood.warp, now)
          else if (this.react?.leave(e.seat, this.index(v), at, now)) break
          else if (this.spare.b.length() > 4) this.erupt(at, this.spare.b.clone(), now)
          break
        case What.Clack:
          this.fx.burst(Look.Star, at, 3, { up: 0.5, out: 0.7, size: 0.22, life: 0.25, color: new Color(1, 1, 0.9), fall: 0 }, now)
          break
        case What.Rest:
          this.react?.rest(e.seat, this.index(v), me)
          break
        case What.Cue:
          this.react?.cue(e, this.index(v), me, now)
          break
      }
    }
  }

  private splash(at: Vector3, now: number) {
    const pool = this.view.mood.pool
    const [drop, mist] = pool ? [pool.drop, pool.mist] : [new Color(0.75, 0.93, 1), new Color(0.88, 0.97, 1)]
    const ring = pool ? pool.drop : new Color(0.9, 1, 1)
    this.fx.burst(Look.Drop, at, 26, { up: 3.4, out: 1.5, size: 0.075, life: 0.8, color: drop, alpha: 0.9, fall: 9.8, spread: 0.12 }, now)
    this.fx.burst(Look.Puff, at, 7, { up: 0.9, out: 0.9, size: 0.32, life: 0.6, color: mist, alpha: 0.6, fall: 1.5 }, now)
    this.fx.add(Look.Ring, at.clone().setY(at.y + 0.03), new Vector3(), 1.1, 0.9, ring, 0.7, 0, now)
    this.fx.add(Look.Ring, at.clone().setY(at.y + 0.03), new Vector3(), 0.7, 1.3, ring, 0.5, 0, now)
  }

  /**
   * 物理的地只鋪到球道附近，飛得更遠的球會穿過畫面上的地面一路往下掉。
   * 看球底下還有沒有地，沒有的話鏡頭就不跟了（`away`）；外海沒有物理的水，水花也在這裡補。
   */
  private stray(i: number, at: Vector3, now: number) {
    const p = this.physics
    const { sea } = this.view.mood
    const phase = p.phase(i)
    let away = 0
    if ((phase === Phase.Live || phase === Phase.Out) && p.on(i) === Mat.Air) {
      const k = p.ray(at, at.clone().setY(at.y - 60))
      if (k < 1) this.floors[i] = at.y - 60 * k
      else if (at.y < this.floors[i]) away = 2
      else if (phase === Phase.Out) away = 1
    } else this.floors[i] = at.y - RADIUS
    if (away === 2 && this.away[i] !== 2 && sea !== undefined && this.floors[i] < sea + 0.3) {
      const spot = at.clone().setY(sea)
      this.splash(spot, now)
      this.sounds.splash(spot, i === this.state?.you)
    }
    this.away[i] = away
  }

  /** 撞到會響的：最近的那一格響一聲。琴鍵很寬，只看沿著球道的那個方向；寫著多大的（木樁、鋼管）看實際的距離 */
  private chime(at: Vector3, me: boolean) {
    let best = 2
    let step = 0
    for (const m of this.view.world!.head.marks) {
      if (m.kind !== 'note') continue
      const far = Math.hypot(at.x - m.at[0], at.z - m.at[2])
      const off = m.reach ? far : Math.abs(at.x - m.at[0])
      if (far < 4 && off < best) [best, step] = [off, m.size ?? 0]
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

  /** 進出星門：閃一下，亮晶晶的碎片往四面八方飛 */
  private warp(at: Vector3, color: Color[], now: number) {
    this.fx.burst(Look.Star, at, 4, { up: 0.2, out: 0.3, size: 1.5, life: 0.32, color, fall: 0 }, now)
    this.fx.burst(Look.Drop, at, 26, { up: 1.5, out: 2.4, size: 0.05, life: 0.7, color, alpha: 0.95, fall: 0.5 }, now)
    this.fx.burst(Look.Puff, at, 8, { up: 0.4, out: 0.9, size: 0.5, life: 0.6, color, alpha: 0.22, fall: 0 }, now)
  }

  /** 電磁砲的線圈：球衝過去就閃一下、響一聲，一個比一個高；衝出砲口的時候放電 */
  private coils(now: number) {
    const { a, b } = this.spare
    this.view.world!.head.marks.forEach((m, n) => {
      if (m.kind !== 'coil' && m.kind !== 'zap') return
      const last = m.kind === 'zap'
      b.set(...m.at)
      this.balls.forEach((_, i) => {
        const key = n * 8 + i
        const far = this.physics.phase(i) === Phase.Live ? this.physics.position(i, a).distanceTo(b) : Infinity
        if (far > 1.2) this.passed.delete(key)
        if (far > 0.72 || this.passed.has(key) || this.physics.velocity(i, a).length() < 1.5) return
        this.passed.add(key)
        const gain = i === this.state?.you ? 1 : 0.6
        const blue = [new Color(0.5, 1.5, 2.2), new Color(1.6, 1.9, 2.2)]
        this.fx.burst(Look.Star, b, last ? 7 : 3, { up: 0.3, out: 0.8, size: last ? 1.7 : 0.9, life: last ? 0.28 : 0.2, color: blue, fall: 0 }, now)
        if (!last) return this.sounds.note(m.size ?? 0, 0.8 * gain, b, 'coil')
        this.fx.burst(Look.Drop, b, 30, { up: 1.2, out: 1.6, size: 0.05, life: 0.6, color: blue, alpha: 0.95, fall: 1.5, way: a.clone().multiplyScalar(0.55) }, now)
        this.sounds.extra('zap', gain, b)
        if (i === this.state?.you) this.rig.punch(6)
      })
    })
  }

  /** 火山爆發：岩漿從湖裡噴上天，一塊一塊掉下來 */
  private burn(at: Vector3, size: number, now: number, dt: number) {
    const hot = [new Color(3, 1.5, 0.4), new Color(2.4, 0.62, 0.1), new Color(1.5, 0.2, 0.04)]
    const many = (rate: number) => Math.floor(rate * dt + Math.random())
    this.fx.burst(Look.Drop, at, many(230), { up: 14, out: 4.2, size: 0.24, life: 2.6, color: hot, fall: 9.8, spread: size * 1.7 }, now)
    this.fx.burst(Look.Star, at, many(90), { up: 10, out: 5, size: 0.2, life: 1.9, color: hot, fall: 4, spread: size * 1.7 }, now)
    this.fx.burst(Look.Smoke, at, many(14), { up: 5.5, out: 1.6, size: 3.4, life: 4.4, color: [new Color(0.2, 0.16, 0.16), new Color(0.36, 0.26, 0.22)], alpha: 0.5, fall: -0.1, spread: size * 1.4 }, now)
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
    if (this.view.mood.air === 'snow') return new Color(0.94, 0.97, 1)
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
    if (v && this.strolling && this.until(v) <= FLY + PAUSE) this.sync(v, this.viewAt)
    // 後半場的地圖還沒換好的時候，畫面上還是上一洞的場景
    if (v && this.opened === this.key(v)) this.play(v, now, dt)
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
    this.second = at / HZ

    const me = v.you
    const alive = this.alive(v)
    const mineNow = alive ? me : null
    // 自己打完了：看別人。正在看的人打完，先停一下（火山爆發、蛋糕的彩帶停久一點）再換下一個
    if (mineNow !== null) this.focusSeat = mineNow
    else if (!p.playing(this.focusSeat)) {
      if (this.over.seat !== this.focusSeat) this.over = { seat: this.focusSeat, at: now }
      const next = v.seats.findIndex((_, s) => p.playing(s))
      const stay = p.phase(this.focusSeat) !== Phase.Cup ? 500 : this.blast ? 3000 : 1600
      if (next >= 0 && now - this.over.at > stay) {
        this.focusSeat = next
        this.signal({ type: 'focus', seat: next })
      }
    } else this.over.seat = -1

    const u = this.view.uniforms
    const { a, b: up, c: vel } = this.spare
    const tags: HudFrame['tags'] = []
    const cup = this.view.world!.head.holes[this.index(v)].cup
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
      this.stray(i, a, time)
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
      this.view.world!.probe(a, ball.light, true)
      this.react?.shine(a, ball.light)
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
    this.balls.forEach((b, i) => (this.speeds[i] = b.mesh.visible ? p.velocity(i, vel).length() : -1))
    this.react?.update({ hole: this.index(v), tick: at, now: time, dt, balls: this.balls, speeds: this.speeds, me, focus: this.focusSeat })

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
      const phase = p.phase(this.focusSeat)
      const ride = phase === Phase.Ride ? this.view.mood.ride : undefined
      const under = ride === 'above'
      // 掉進洞裡、沉到水裡、飛出地圖：看著原來的地方就好，跟下去的話會把地面也看穿
      const gone = phase === Phase.Sunk || phase >= Phase.Cup || this.away[this.focusSeat] > 0
      if (!gone || this.seenSeat !== this.focusSeat) this.seen.copy(ball.at)
      const sunk = cup[1] + RADIUS - this.seen.y
      if (sunk > 0 && sunk < 0.6 && Math.hypot(this.seen.x - cup[0], this.seen.z - cup[2]) < 0.3) this.seen.y += sunk
      this.seenSeat = this.focusSeat
      const target = this.under.copy(this.seen)
      if (under) {
        // 從球到鏡頭這一段最高的地方：只看球的話，球先穿過去了，鏡頭會鑽進牠剛離開的石像裡
        const { b } = this.spare
        let k = 1
        for (let i = 0; i < 5; i++) {
          b.lerpVectors(ball.at, this.view.camera.position, i / 4).setY(ball.at.y)
          k = Math.min(k, p.ray(a.copy(b).setY(b.y + 14), b))
        }
        if (k < 0.96) target.y += 14 * (1 - k)
      }
      // 坐在火箭裡、被鯉魚含著、被雪怪吞下去：退遠一點看清楚，也不管牆
      const aboard = ride === 'far' || (rocket !== null && this.inRocket(v, this.focusSeat) && rocket.carries(this.rider))
      const rises = phase === Phase.Live && !gone && p.rises(this.focusSeat)
      this.rig.marvel(phase === Phase.Cup && ball.fade > LOOK_UP ? this.finale : null)
      this.rig.update(this.view.camera, target, dt, power ?? 0, aboard ? () => 2 : (x, y) => p.ray(x, y), { loose: under, back: aboard ? 2.7 : 1, rises })
      u.focus.value.set(this.seen.x, this.seen.y, this.seen.z, this.rig.flying || this.rig.below || under || aboard ? 0 : this.rig.gap)
      u.wall.value = this.rig.wall
      u.pane.value.set(this.rig.hidden, this.rig.tall)
      const my = me === null ? null : this.balls[me]
      if (my) {
        const color = this.colors[me!]
        this.arrow.update(my.at, this.rig.yaw, power, this.last, canShoot, color, this.ground, dt)
        this.putter.update(my.at, this.rig.yaw, power, canShoot, my.light, dt)
      }
      // 玩具房的彈珠軌道：最後一段是照著軌道走的，聲音還是在木頭上滾
      const slide = rocket instanceof Rocket && phase === Phase.Ride && !aboard
      this.sounds.roll(phase === Phase.Live || slide ? p.velocity(this.focusSeat, vel).length() : 0, slide ? Mat.Wood : p.on(this.focusSeat))
    }
    this.flag.group.visible = true
    this.view.world!.probe(a.set(...cup), LIGHT)
    this.flag.light(LIGHT)
    this.flag.update(a.set(...cup), near, dt)
    this.drift(time, dt)
    this.coils(time)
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

  /** 這個人的球被火箭（鯉魚）載著 */
  private inRocket(v: GolfView, seat: number): boolean {
    return this.rocket !== null && this.index(v) === this.rocket.hole && this.physics.phase(seat) === Phase.Ride && this.physics.zone(seat) === this.rocket.zone
  }

  /** 火箭（鯉魚）要載誰：正在看的那一個優先 */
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
      if (m.kind === 'train' || (m.kind === 'beat' && m.mover !== undefined)) {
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

  /** 地圖上一直冒東西的地方：風、蒸氣、火。`dt` 是這一格幾秒 */
  private puffs(time: number, dt: number) {
    const { a, b } = this.spare
    const cam = this.view.camera.position
    for (const m of this.view.world!.head.marks) {
      const p = m.puff
      // 蠟燭剛被吹熄，過一下會自己再點起來
      if (!p || (this.blast?.kind === 'party' && m.hole === this.blast.hole)) continue
      const far = a.set(...m.at).distanceToSquared(cam)
      // 大團的煙（火山口、岩漿流進海裡）從島的另一頭也看得到
      const reach = 45 + 24 * Math.max(0, p.size - 1)
      if (far > reach * reach) continue
      if (p.clock) {
        const [period, phase, duty] = p.clock
        const u = this.second / period + phase
        if (u - Math.floor(u) >= duty) continue
      }
      // 遠的、畫質低的少冒一點
      let n = p.rate * Math.min(dt, 0.1) * (far > 20 * 20 ? 0.6 : 1) * (this.view.quality === 'low' ? 0.5 : 1)
      for (; n > 0; n--) {
        if (Math.random() > n) break
        const spread = (k: number) => (Math.random() * 2 - 1) * k
        a.set(m.at[0] + spread(p.box[0]), m.at[1] + spread(p.box[1]), m.at[2] + spread(p.box[2]))
        b.set(p.way[0] + spread(p.wild), p.way[1] + spread(p.wild), p.way[2] + spread(p.wild))
        const c = p.color[Math.floor(Math.random() * p.color.length)]
        this.fx.add(Look[p.look], a, b, p.size * (0.7 + Math.random() * 0.6), p.life * (0.75 + Math.random() * 0.5), TINT.setRGB(...c), p.alpha, p.fall, time)
      }
    }
  }

  /** 打完最後一洞：蛋糕上的蠟燭一起熄掉，各冒一縷煙 */
  private wish(hole: number, now: number) {
    const { a, b } = this.spare
    for (const m of this.view.world!.head.marks) {
      if (!m.puff || m.hole !== hole) continue
      a.set(...m.at)
      for (let i = 0; i < 5; i++) this.fx.add(Look.Smoke, a, b.set((Math.random() - 0.5) * 0.16, 0.45 + i * 0.16, (Math.random() - 0.5) * 0.16), 0.24, 2.2 + i * 0.25, SMOKE, 0.42, -0.03, now)
    }
  }

  /** 蛋糕周圍一圈拉炮輪流噴彩帶 */
  private cheer(at: Vector3, size: number, now: number, dt: number) {
    const many = Math.min(9, Math.round(dt * 260 * (this.view.quality === 'low' ? 0.5 : 1)))
    const { a, b } = this.spare
    for (let i = 0; i < many; i++) {
      const q = (Math.floor(Math.random() * 6) + Math.sin(now * 7) * 0.1) * (Math.PI / 3)
      const [x, z] = [Math.cos(q), Math.sin(q)]
      const up = 5.2 + Math.random() * 4.2
      a.set(at.x + x * size * 0.8, at.y, at.z + z * size * 0.8)
      b.set(-x * 1.3 + (Math.random() - 0.5) * 3, up, -z * 1.3 + (Math.random() - 0.5) * 3)
      this.fx.add(Look.Paper, a, b, 0.13 + Math.random() * 0.1, 2.6 + Math.random() * 1.6, PARTY[Math.floor(Math.random() * PARTY.length)], 1, 3.6, now)
    }
  }

  /** 煙囪的煙；鯨魚每隔幾秒自己噴一點水 */
  private drift(time: number, dt: number) {
    this.puffs(time, dt)
    this.fireworks?.update(this.second, this.view.camera.position, this.fx, time, dt, this.view.quality === 'low', (name, at) => this.sounds.extra(name, name === 'launch' ? 1.2 : 2.4, at))
    if (this.gush) {
      this.spout(this.gush.at, this.gush.size, 6, time)
      if (time > this.gush.until) this.gush = null
    }
    if (this.blast) {
      const { kind, at, size, since, until } = this.blast
      if (kind === 'crater') this.burn(at, size, time, dt)
      else if (time < since + 1.5) this.cheer(at, size, time, dt)
      if (time > until) this.blast = null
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
      this.fx.add(Look.Smoke, a, b, 0.62, 4.6, SMOKE, 0.34, -0.03, time)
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
    this.rig.gaze(this.view.camera, shot, s.time / SCENE, wide < 700 || this.state ? 0 : MENU / wide)
    // 旗子插在離畫面中間最近的洞
    const { a, b } = this.spare
    a.set(...shot[1])
    const far = (h: (typeof holes)[number]) => b.set(...h.cup).distanceTo(a)
    const h = holes.reduce((x, y) => (far(y) < far(x) ? y : x))
    this.flag.update(b.set(...h.cup), 9, dt)
    this.view.world!.probe(this.spare.b, LIGHT)
    this.flag.light(LIGHT)
    this.second = time
    this.drift(time, dt)
    this.react?.update({ hole: null, tick: time * HZ, now: time, dt, balls: this.balls, speeds: [], me: null, focus: 0 })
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
    this.react?.dispose()
    this.makeBalls(0)
    this.flag?.dispose()
    this.putter?.dispose()
    this.arrow?.dispose()
    this.fx.dispose()
    this.view.dispose()
    this.canvas.remove()
  }
}
