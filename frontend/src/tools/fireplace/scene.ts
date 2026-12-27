// 壁爐：把火焰（fire.ts）、木柴（wood.ts）和 Blender 算好的底圖（plates/）接在一起，處理使用者的操作。
import type { Kit, Mesh, Multi, Pair as Pairs, Shader, Target, Tex } from '../kit/scene/gl'
import { Pair } from '../kit/scene/gl'
import { Loader } from '../kit/scene/load'
import { Post } from '../kit/scene/post'
import type { Level, Point, Scene, Setup } from '../kit/scene/Stage'
import { Fire, LOGS } from './fire'
import * as looks from './looks'
import { AIM, CANDLES, COVER, EYE, RATIO, ZONES } from './looks'
import { Pile, type Happening, type Kind, type Log, type Vec } from './wood'

const FILES = import.meta.glob<string>(['./plates/*.webp', './wood/*'], { eager: true, query: '?url&no-inline', import: 'default' })

/** 大圖裡一條多高（`logs.py` 的 TALL） */
const ROW = 384
const SPARKS = 160
/** 旁邊那疊木柴在畫面上的位置（z = 0 的平面，公尺） */
const STACK = { x0: 0.9, x1: 1.45, y0: -0.18, y1: 0.36 }
const HOME: Vec = [1.0, 0.36, 0.55]

export interface Mood {
  /** 爐子裡有幾根木柴 */
  logs: number
  /** 炭火多旺（0～1） */
  embers: number
  /** 火多大（根數） */
  blaze: number
  /** 還剩幾根的柴可以燒 */
  fuel: number
  /** 總共放過幾根 */
  added: number
}

export type Noise = Happening | { kind: 'pop' | 'whoosh' | 'grab' | 'poke' | 'match' | 'puff'; at: Vec; force: number }

export interface Options {
  lamp: boolean
  /** 自動添柴 */
  tend: boolean
  /** 燒多快 */
  rate: number
  near: boolean
}

interface Spark {
  p: Vec
  v: Vec
  heat: number
  life: number
  size: number
}

/** 正在做的動作：手上拿著木柴、用火鉗撥、木柴自己飛過去 */
type Hand =
  | { what: 'log'; log: Log; to: Vec; speed: Vec }
  | { what: 'poke'; at: Vec; speed: Vec; since: number }

interface Flight {
  log: Log
  from: Vec
  to: Vec
  t: number
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo)

export class Fireplace implements Scene {
  readonly pile: Pile
  private options: Options = { lamp: false, tend: false, rate: 1, near: false }
  candles = [1, 1, 1]
  onNoise: (n: Noise) => void = () => {}
  onMood: (m: Mood) => void = () => {}

  /** 火焰的樣子：細紋多明顯、多濃、總共最多幾根的氣（再多就太滿了） */
  look = { fuzz: 0.7, dense: 1, most: 1.6 }

  private kit: Kit
  private fire: Fire
  private post: Post
  private tex: Record<'fire' | 'glow' | 'lamp' | 'moon' | 'tint' | 'mask' | 'coals' | 'wood' | 'bump' | 'charred', Tex>
  private models: { mesh: Mesh; lo: Vec; hi: Vec; kind: Kind & { girth: number } }[]
  private poker: Mesh
  private shaders: Record<'share' | 'swirl' | 'base' | 'log' | 'iron' | 'march' | 'join' | 'spark' | 'wick', Shader>
  private zones: Pairs
  private many: Multi | null = null
  private flat: Target | null = null
  private flames: Target | null = null
  private done: Target | null = null
  private dots: Tex
  private swirl: Target
  private dotData = new Float32Array(SPARKS * 8)
  private sparks: Spark[] = []
  private size = { w: 1, h: 1 }
  private view = { x: 0, y: AIM, w: COVER / 2, h: COVER / 2 / RATIO }
  private zoom = 0
  private lampOn = 0
  private burning = [1, 1, 1]
  private time = 0
  private count = 0
  private hand: Hand | null = null
  private flights: Flight[] = []
  private pokerAt: { tip: Vec; show: number; hot: number } = { tip: [0.3, 0.3, 0.3], show: 0, hot: 0 }
  private autoPoke = 0
  private fanning = 0
  private fan = false
  private added = 0
  private tell = 0
  private level: Level
  private popAt = 1

  constructor(kit: Kit, level: Level, tex: Fireplace['tex'], models: Fireplace['models']) {
    this.kit = kit
    this.level = level
    this.tex = tex
    this.models = models
    this.fire = new Fire(kit, level.detail)
    this.post = new Post(kit)
    this.pile = new Pile(models.map((m) => m.kind))
    this.zones = new Pair(kit, 8, 1, 'half4', { linear: false })
    this.dots = kit.texture(SPARKS, 2, 'full4', { linear: false })
    this.poker = poker(kit)
    this.swirl = kit.target(256, 256, 'rgba8', { repeat: true })
    this.shaders = {
      share: kit.shader('share', looks.SHARE),
      swirl: kit.shader('swirl', looks.SWIRL),
      base: kit.shader('base', looks.BASE),
      log: kit.shader('log', looks.LOG_FRAG, looks.LOG_VERT),
      iron: kit.shader('iron', looks.IRON_FRAG, looks.IRON_VERT),
      march: kit.shader('march', looks.MARCH),
      join: kit.shader('join', looks.JOIN),
      spark: kit.shader('spark', looks.SPARK_FRAG, looks.SPARK_VERT),
      wick: kit.shader('wick', looks.WICK_FRAG, looks.WICK_VERT),
    }
    kit.fill(this.shaders.swirl, this.swirl, {})
    this.begin()
  }

  /** 一進來就是燒了一陣子的火 */
  private begin() {
    const { pile } = this
    pile.make([0.0, 0.2, -0.09], [1, 0.02, 0.06], { kind: 0, burn: 0.34, lit: 1, snap: 0.7 })
    pile.make([0.01, 0.22, 0.09], [1, 0, -0.1], { kind: 1, burn: 0.22, lit: 1, snap: 0.62 })
    for (let i = 0; i < 50; i++) pile.move(1 / 60)
    pile.make([-0.04, 0.42, 0.02], [0.86, 0.1, 0.5], { kind: 2, burn: 0.12, lit: 0.95 })
    for (let i = 0; i < 90; i++) pile.move(1 / 60)
    pile.make([0.05, 0.55, -0.02], [0.9, -0.05, -0.36], { kind: 3, burn: 0.06, lit: 0.8 })
    for (let i = 0; i < 140; i++) pile.move(1 / 60)
    pile.happened = []
    this.fire.embers = pile.embers
    this.fire.setLogs(pile.fuels())
  }

  /** 讓火先燒一下，第一眼就有火 */
  warm(steps: number) {
    for (let i = 0; i < steps; i++) this.fire.step(1 / 60)
  }

  // ───────────── 畫面大小、看哪裡 ─────────────

  resize(w: number, h: number) {
    this.size = { w, h }
    const { kit } = this
    this.many?.drop()
    for (const t of [this.flat, this.flames, this.done]) kit.drop(t)
    const samples = this.level.detail === 'low' ? 2 : 4
    this.many = kit.multi(w, h, samples)
    this.flat = kit.target(w, h, 'half4')
    const k = this.level.detail === 'high' ? 1 : this.level.detail === 'medium' ? 0.66 : 0.5
    this.flames = kit.target(Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k)), 'half4')
    this.done = kit.target(w, h, 'light')
    this.post.resize(w, h)
    this.aim()
  }

  setLevel(level: Level) {
    const changed = level.detail !== this.level.detail
    this.level = level
    // 模擬的格子也換小的；火會重新長出來，先多跑幾步
    if (changed) {
      this.fire = new Fire(this.kit, level.detail)
      this.fire.embers = this.pile.embers
      this.fire.setLogs(this.pile.fuels())
      this.warm(20)
    }
    const { w, h } = this.size
    this.resize(w, h)
  }

  /** 照畫面的長寬決定看多寬：橫的看到整座壁爐，直的（手機）看到爐口和上面的蠟燭 */
  private aim() {
    const ratio = this.size.w / this.size.h
    const tall = COVER / RATIO
    // 遠：橫的 2.35 公尺寬；直的至少看得到整個爐口
    let w = ratio > 1 ? Math.min(COVER, tall * ratio, 1.72 + ratio * 0.46) : 1.18 + 0.12 * ratio
    let y = 0.55
    let h = w / ratio
    if (h > tall) {
      h = tall
      w = h * ratio
    }
    const nw = ratio > 1 ? 1.24 * Math.max(1, ratio / 1.6) : 0.98
    const nh = nw / ratio
    const k = this.zoom
    w += (nw - w) * k
    h = w / ratio
    y += ((ratio > 1 ? 0.33 : 0.36 + Math.max(0, nh - 0.9) * 0.2) - y) * k
    y = clamp(y, AIM - tall / 2 + h / 2, AIM + tall / 2 - h / 2)
    this.view = { x: 0, y, w: w / 2, h: h / 2 }
  }

  /** 畫面上的位置 → z = 0 的平面 */
  private plane(p: Point): [number, number] {
    const { view } = this
    return [view.x + (p.x * 2 - 1) * view.w, view.y + (1 - p.y * 2) * view.h]
  }

  /** 平面上的一點在深度 z 是哪裡 */
  private deep([x, y]: [number, number], z: number): Vec {
    const k = (EYE[2] - z) / EYE[2]
    return [EYE[0] + (x - EYE[0]) * k, EYE[1] + (y - EYE[1]) * k, z]
  }

  // ───────────── 操作 ─────────────

  set(options: Partial<Options>) {
    Object.assign(this.options, options)
  }

  down(p: Point) {
    const at = this.plane(p)
    const wide = p.touch ? 1.7 : 1
    for (const [i, c] of CANDLES.entries()) {
      const s = this.onScreen(c)
      if (Math.abs(s[0] - at[0]) < 0.045 * wide && Math.abs(s[1] - 0.03 - at[1]) < 0.1) {
        this.toggleCandle(i)
        return false
      }
    }
    if (at[0] > STACK.x0 && at[0] < STACK.x1 && at[1] < STACK.y1 && at[1] > STACK.y0) {
      const log = this.fresh(this.deep(at, 0.6))
      log.held = true
      this.hand = { what: 'log', log, to: this.deep(at, 0.6), speed: [0, 0, 0] }
      this.onNoise({ kind: 'grab', at: log.a, force: 0.6 })
      return true
    }
    if (Math.abs(at[0]) < 0.5 && at[1] > -0.02 && at[1] < 0.72) {
      this.hand = { what: 'poke', at: this.reach(at), speed: [0, 0, 0], since: 0 }
      return true
    }
    return false
  }

  /** 火鉗伸到多深：碰到最近的木柴為止 */
  private reach(at: [number, number]): Vec {
    let z = 0.13
    for (const l of this.pile.logs) {
      if (l.held) continue
      for (const s of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const q: Vec = [l.a[0] + (l.b[0] - l.a[0]) * s, l.a[1] + (l.b[1] - l.a[1]) * s, l.a[2] + (l.b[2] - l.a[2]) * s]
        const f = this.onScreen(q)
        if (Math.hypot(f[0] - at[0], f[1] - at[1]) < l.r * 1.6) z = Math.max(z, q[2] + l.r * 0.6)
      }
    }
    return this.deep(at, Math.min(z, 0.19))
  }

  private onScreen(q: Vec): [number, number] {
    const k = EYE[2] / (EYE[2] - q[2])
    return [EYE[0] + (q[0] - EYE[0]) * k, EYE[1] + (q[1] - EYE[1]) * k]
  }

  move(p: Point, held: boolean): string | void {
    const at = this.plane(p)
    const { hand } = this
    if (held && hand) {
      if (hand.what === 'log') {
        // 靠近爐口就往裡面伸
        const inside = smooth(0.62, 0.42, Math.abs(at[0])) * smooth(0.78, 0.6, at[1])
        const z = 0.6 - 0.58 * inside
        const to = this.deep(at, z)
        if (inside > 0.5) to[0] = clamp(to[0], -0.2, 0.2)
        to[1] = clamp(to[1], z > 0.25 ? 0.05 : 0.16, z > 0.25 ? 1.2 : 0.6)
        hand.to = to
      } else {
        const to = this.reach([clamp(at[0], -0.44, 0.44), clamp(at[1], 0.05, 0.66)])
        for (let i = 0; i < 3; i++) hand.speed[i] += (to[i] - hand.at[i]) * 14
        hand.at = to
      }
      return 'grabbing'
    }
    if (at[0] > STACK.x0 && at[0] < STACK.x1 && at[1] < STACK.y1) return 'grab'
    for (const c of CANDLES) {
      const s = this.onScreen(c)
      if (Math.abs(s[0] - at[0]) < 0.045 && Math.abs(s[1] - 0.03 - at[1]) < 0.1) return 'pointer'
    }
    if (Math.abs(at[0]) < 0.5 && at[1] > -0.02 && at[1] < 0.72) return 'crosshair'
  }

  up() {
    const { hand } = this
    this.hand = null
    if (hand?.what !== 'log') return
    const { log, speed } = hand
    const z = (log.a[2] + log.b[2]) / 2
    if (z > 0.24) {
      // 沒有拿到爐子裡：放回旁邊那疊
      this.pile.logs.splice(this.pile.logs.indexOf(log), 1)
      return
    }
    log.held = false
    const v: Vec = [clamp(speed[0], -1.2, 1.2), clamp(speed[1], -1.5, 1), clamp(speed[2], -0.6, 0.2)]
    log.va = [...v]
    log.vb = [...v]
    this.added++
  }

  private fresh(at: Vec) {
    // 太多根就把快燒完的收掉
    const { pile } = this
    while (pile.logs.length >= LOGS) {
      const old = pile.logs.filter((l) => !l.held).sort((a, b) => b.burn - a.burn)[0]
      if (!old) break
      pile.logs.splice(pile.logs.indexOf(old), 1)
    }
    return pile.make(at, [0.95, 0.03, 0.3])
  }

  /** 按鈕：從旁邊拿一根，自己飛進爐子裡 */
  addLog() {
    const log = this.fresh(HOME)
    log.held = true
    this.onNoise({ kind: 'grab', at: HOME, force: 0.6 })
    // 往比較空的那一邊放
    const lean = this.pile.logs.filter((l) => l !== log).reduce((n, l) => n + l.a[2] + l.b[2], 0)
    this.flights.push({ log, from: [...HOME], to: [rand(-0.05, 0.05), 0.5, clamp(-lean * 0.2 + rand(-0.05, 0.05), -0.09, 0.09)], t: 0 })
    this.added++
  }

  /** 按鈕：自己拿火鉗撥兩下 */
  pokeOnce() {
    if (!this.hand) this.autoPoke = 1.5
  }

  /** 按住搧風 */
  blow(on: boolean) {
    if (on && !this.fan) this.onNoise({ kind: 'whoosh', at: [0, 0.2, 0.3], force: 1 })
    this.fan = on
  }

  /** 火熄了：重新點 */
  match() {
    if (!this.pile.logs.some((l) => !l.held && l.burn < 0.7)) this.addLog()
    this.pile.light()
    this.onNoise({ kind: 'match', at: [0, 0.15, 0.1], force: 1 })
    this.fire.puff = [rand(-0.1, 0.1), 0.14, 0.05, 1]
  }

  toggleCandle(i: number) {
    this.candles[i] = this.candles[i] > 0 ? 0 : 1
    this.onNoise({ kind: this.candles[i] ? 'match' : 'puff', at: CANDLES[i], force: 0.4 })
  }

  // ───────────── 每個畫面 ─────────────

  frame(dt: number) {
    const { pile, fire } = this
    this.time += dt
    this.count++
    this.lampOn += ((this.options.lamp ? 1 : 0) - this.lampOn) * Math.min(1, dt * 4)
    const zoom = this.zoom + ((this.options.near ? 1 : 0) - this.zoom) * Math.min(1, dt * 2.6)
    if (Math.abs(zoom - this.zoom) > 1e-4) {
      this.zoom = zoom
      this.aim()
    }
    this.fanning += ((this.fan ? 1 : 0) - this.fanning) * Math.min(1, dt * (this.fan ? 5 : 2.5))

    this.carry(dt)
    this.stoke(dt)
    pile.move(dt)
    pile.burn(dt, this.options.rate, this.fanning)
    if (this.options.tend && !this.flights.length && pile.fuel < 2.1 && pile.logs.length < 9) this.addLog()
    for (const h of pile.happened.splice(0)) this.happen(h)

    fire.embers = pile.embers * (0.5 + 0.5 * Math.min(1, pile.blaze + 0.25)) + this.fanning * 0.25 * pile.embers
    fire.blow = this.fanning
    const side = Math.sin(this.time * 1.7) > 0 ? 1 : -1
    fire.wind = [side * 0.16, 0.1, 0.1, this.fanning * 1.1]
    fire.puff[3] = Math.max(0, fire.puff[3] - dt * 5)
    fire.setLogs(this.supply())
    const steps = clamp(Math.round(dt * 60), 1, 2)
    for (let i = 0; i < steps; i++) fire.step(Math.min(1 / 50, dt / steps))
    fire.light()

    this.fly(dt)
    this.crackle(dt)
    this.paint()
    if ((this.tell -= dt) < 0) {
      this.tell = 0.25
      const live = pile.logs.filter((l) => !l.held)
      this.onMood({ logs: live.length, embers: pile.embers, blaze: pile.blaze, fuel: pile.fuel, added: this.added })
    }
  }

  /** 每根木柴冒多少氣；柴很多的時候大家分，火不會大到冒出爐口 */
  private supply() {
    const list = this.pile.fuels()
    const sum = list.reduce((n, l) => n + l.gas, 0)
    const k = sum > this.look.most ? (this.look.most / sum) ** 0.65 : 1
    for (const l of list) l.gas *= k
    return list
  }

  /** 手上的木柴跟著指標走；按鈕叫的自己飛 */
  private carry(dt: number) {
    const place = (log: Log, c: Vec, dir: Vec) => {
      const n = Math.hypot(...dir)
      for (let i = 0; i < 3; i++) {
        const h = (dir[i] / n) * log.length * 0.5
        log.a[i] = c[i] - h
        log.b[i] = c[i] + h
      }
      log.va = [0, 0, 0]
      log.vb = [0, 0, 0]
      log.rest = 0
    }
    const { hand } = this
    if (hand?.what === 'log') {
      const { log } = hand
      const c: Vec = [0, 1, 2].map((i) => (log.a[i] + log.b[i]) / 2) as Vec
      const k = Math.min(1, dt * 14)
      const next = c.map((v, i) => v + (hand.to[i] - v) * k) as Vec
      hand.speed = hand.speed.map((v, i) => v * 0.7 + ((next[i] - c[i]) / Math.max(dt, 1e-3)) * 0.3) as Vec
      // 還在外面時斜斜拿著，進爐子前轉平
      const out = smooth(0.1, 0.55, next[2])
      place(log, next, [0.95, 0.06 + 0.25 * out + clamp(hand.speed[1] * 0.05, -0.2, 0.2), 0.12 + 0.5 * out])
      log.roll += clamp(hand.speed[0], -2, 2) * dt * 0.6
    }
    for (const f of [...this.flights]) {
      f.t += dt / 0.95
      const t = Math.min(1, f.t), e = t * t * (3 - 2 * t)
      const { from, to } = f
      // 先到爐口前面，再往裡面送
      const inn = smooth(0.5, 1, t)
      const at: Vec = [from[0] + (to[0] - from[0]) * smooth(0, 0.62, t), from[1] + (0.42 - from[1]) * e + 0.16 * Math.sin(Math.PI * Math.min(1, t * 1.5)) * (1 - inn), 0.56 + (to[2] - 0.56) * inn]
      place(f.log, at, [0.95, 0.05 + 0.3 * (1 - e), 0.12 + 0.6 * (1 - inn) * (1 - 0.6 * e)])
      if (t >= 1) {
        f.log.held = false
        f.log.va = [0.1, -0.5, -0.1]
        f.log.vb = [-0.1, -0.9, 0]
        this.flights.splice(this.flights.indexOf(f), 1)
      }
    }
  }

  /** 火鉗 */
  private stoke(dt: number) {
    const { hand, pokerAt, pile } = this
    let tip: Vec | null = null
    let push: Vec = [0, 0, 0]
    if (hand?.what === 'poke') {
      tip = hand.at
      push = hand.speed.map((v) => clamp(v, -1.6, 1.6)) as Vec
      hand.speed = hand.speed.map((v) => v * Math.exp(-dt * 16)) as Vec
      hand.since += dt
    } else if (this.autoPoke > 0) {
      const t = 1.5 - (this.autoPoke -= dt)
      const s = Math.sin(t * 9)
      tip = this.reach([0.1 * Math.cos(t * 3.1), 0.2 + 0.05 * s])
      push = [s * 0.55, Math.max(0, s) * 0.75, -0.05]
    }
    pokerAt.show += ((tip ? 1 : 0) - pokerAt.show) * Math.min(1, dt * 12)
    if (!tip) {
      pokerAt.tip[2] += dt * 1.2 * (1 - pokerAt.show)
      pokerAt.hot = Math.max(0, pokerAt.hot - dt * 0.05)
      return
    }
    const k = Math.min(1, dt * 20)
    for (let i = 0; i < 3; i++) pokerAt.tip[i] += (tip[i] + (i === 2 ? 0.005 : 0) - pokerAt.tip[i]) * k
    pokerAt.hot = Math.min(0.75, pokerAt.hot + dt * 0.03 * (pile.embers + pile.blaze * 0.4))
    const speed = Math.hypot(...push)
    if (speed < 0.12) return
    const hit = pile.poke(pokerAt.tip, push.map((v) => v * Math.min(1, dt * 9)) as Vec)
    const stir = hit * speed + (pokerAt.tip[1] < 0.13 ? speed * 0.6 : 0)
    if (stir > 0.05 && Math.random() < stir * dt * 26) {
      this.burst(pokerAt.tip, Math.ceil(stir * 7), 0.9)
      this.onNoise({ kind: 'poke', at: [...pokerAt.tip], force: clamp(stir, 0.2, 1) })
      this.fire.puff = [pokerAt.tip[0], pokerAt.tip[1], pokerAt.tip[2] - 0.05, clamp(stir * 0.5, 0, 0.6)]
    }
  }

  private happen(h: Happening) {
    const glow = this.pile.embers * 0.6 + Math.min(1, this.pile.blaze) * 0.5
    if (h.kind === 'thud') {
      if (h.at[2] < 0.25) this.burst(h.at, Math.round(26 * h.force * glow), 1 + h.force * 0.6)
    } else this.burst(h.at, Math.round((h.kind === 'snap' ? 34 : 16) * Math.min(1, glow + 0.2)), 1.1)
    this.onNoise(h)
  }

  /** 一把火星往上噴 */
  private burst(at: readonly number[], count: number, power: number) {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= SPARKS) this.sparks.shift()
      const a = Math.random() * Math.PI * 2, s = Math.random() ** 1.5 * 0.55 * power
      this.sparks.push({
        p: [at[0] + rand(-0.05, 0.05), at[1] + rand(-0.01, 0.03), clamp(at[2] + rand(-0.03, 0.05), -0.22, 0.22)],
        v: [Math.cos(a) * s, rand(0.35, 1.5) * power, Math.sin(a) * s * 0.6],
        heat: rand(0.75, 1.2),
        life: rand(0.35, 1.5),
        size: rand(0.0005, 0.0012),
      })
    }
  }

  /** 木柴裡的水氣爆開：啪一聲，噴幾顆火星 */
  private crackle(dt: number) {
    const { pile } = this
    this.popAt -= dt * (0.25 + pile.blaze * 0.55 + this.fanning) * (pile.blaze > 0.05 ? 1 : 0)
    if (this.popAt > 0) return
    this.popAt = -Math.log(1 - Math.random() * 0.98) * 0.9
    const live = pile.logs.filter((l) => !l.held && l.lit > 0.4 && l.burn < 0.85)
    const l = live[Math.floor(Math.random() * live.length)]
    if (!l) return
    const s = Math.random(), force = Math.random() ** 2
    const at: Vec = [l.a[0] + (l.b[0] - l.a[0]) * s, l.a[1] + (l.b[1] - l.a[1]) * s + l.r * 0.5, l.a[2] + (l.b[2] - l.a[2]) * s + l.r * 0.6]
    this.burst(at, Math.round(1 + force * 11), 0.6 + force * 0.7)
    this.onNoise({ kind: 'pop', at, force })
  }

  private fly(dt: number) {
    const t = this.time
    const { dotData: d } = this
    for (const s of [...this.sparks]) {
      s.life -= dt
      s.heat -= dt * 0.55
      if (s.life <= 0 || s.heat <= 0.05) {
        this.sparks.splice(this.sparks.indexOf(s), 1)
        continue
      }
      const [x, y, z] = s.p
      // 熱氣往上帶，路上被小漩渦吹得歪歪扭扭
      const up = 1.5 * Math.exp(-x * x * 9) * Math.min(1, 0.35 + this.pile.blaze * 0.4)
      s.v[0] += ((Math.sin(y * 21 + t * 6.1 + z * 30) + Math.sin(y * 9 - t * 3.3)) * 0.35 - s.v[0]) * dt * 3
      s.v[1] += (up - s.v[1]) * dt * 2.6 - 0.25 * dt
      s.v[2] += (Math.cos(y * 17 + t * 5.3 + x * 24) * 0.25 - s.v[2]) * dt * 3
      for (let i = 0; i < 3; i++) s.p[i] += s.v[i] * dt
      if (s.p[2] < -0.25) s.p[2] = -0.25
      if (s.p[1] < 0.02) s.life = 0
    }
    this.sparks.forEach((s, i) => {
      d.set([...s.p, clamp(s.heat, 0, 1.2) * smooth(0, 0.25, s.life)], i * 4)
      d.set([...s.v, s.size], (SPARKS + i) * 4)
    })
  }

  private paint() {
    const { kit, shaders: s, fire, tex, many, flat, flames, done, pile } = this
    if (!many || !flat || !flames || !done) return
    const { gl } = kit
    const view = [this.view.x, this.view.y, this.view.w, this.view.h]
    // 蠟燭的光微微晃動
    this.candles.forEach((on, i) => (this.burning[i] += (on - this.burning[i]) * 0.12))
    const flick = (i: number) => this.burning[i] * (0.9 + 0.07 * Math.sin(this.time * (7.3 + i) + i * 9) + 0.05 * Math.sin(this.time * (13.1 + i * 2)))
    const candle = ((flick(0) + flick(1) + flick(2)) / 3) * 0.2
    const cell = (0.96 / 16) * (0.96 / 16) * (0.48 / 8)
    const grid = { G: fire.glow, M: fire.m, tilesM: fire.glowTiles }
    kit.fill(s.share, this.zones.to, { ...grid, old: this.zones.from, zoneAt: ZONES.at, zoneSize: ZONES.size, candle: [candle, candle * 0.44, candle * 0.13], keep: 0.55, embers: fire.embers, cell: cell * looks.FLAME * 2.5 })
    this.zones.swap()

    const wood = { logA: fire.ends.a, logB: fire.ends.b, count: fire.ends.count }
    const room = { ...tex, zones: this.zones.from, view, ...wood, lampOn: this.lampOn, moonOn: 0.55, embers: pile.embers, blow: this.fanning, time: this.time % 1000 }

    // 房間和木柴畫在反鋸齒的畫布上
    kit.fill(s.base, many, room)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    for (const l of pile.logs) {
      const m = this.models[l.kind]
      kit.draw(s.log, m.mesh, {
        ...room, ...grid, wood: tex.wood, bump: tex.bump, charred: tex.charred, zoneAt: ZONES.at,
        lo: m.lo, hi: m.hi, a: l.a, b: l.b, roll: l.roll, slim: l.r / l.full, burn: l.burn, lit: l.lit, seed: l.id % 97, row: l.kind * ROW, girth: m.kind.girth, size: m.kind.length, part: l.part,
      })
    }
    const { tip, show, hot } = this.pokerAt
    if (show > 0.02) kit.draw(s.iron, this.poker, { ...room, ...grid, zoneAt: ZONES.at, tip, turn: aimed([0.34, -0.24, 1]), hot, show })
    gl.disable(gl.DEPTH_TEST)
    kit.resolve(many, flat)

    const steps = this.level.detail === 'high' ? 60 : this.level.detail === 'medium' ? 40 : 28
    kit.fill(s.march, flames, { N: fire.n, tiles: fire.tiles, Q: fire.state, scene: flat, swirl: this.swirl, h: fire.h, frame: this.count % 64, time: this.time % 1000, steps, view, fuzz: this.look.fuzz, dense: this.look.dense })
    kit.fill(s.join, done, { ...room, ...grid, scene: flat, flames })

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    if (this.sparks.length) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.dots.tex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPARKS, 2, gl.RGBA, gl.FLOAT, this.dotData)
      kit.many(s.spark, done, { data: this.dots, mask: tex.mask, view, px: [2 / done.width, 2 / done.height] }, 4, this.sparks.length)
    }
    kit.many(s.wick, done, { view, time: this.time % 1000, wick: CANDLES.flatMap((c, i) => [...c, flick(i)]) }, 4, 3)
    gl.disable(gl.BLEND)

    // 火小的時候眼睛會慢慢適應，看得到比較暗的地方
    const bright = clamp(1.7 - 0.45 * Math.min(1.4, pile.blaze) - 0.25 * this.lampOn, 1, 1.6)
    this.post.run(done, null, this.time, { bloom: 0.075, knee: 0.75, vignette: 0.42, noise: 0.012, gain: [bright, bright, bright] })
  }
}

// ───────────── 載入 ─────────────

export async function createFireplace({ kit, level, signal, progress }: Setup): Promise<Fireplace> {
  const loader = new Loader(kit, FILES, signal, progress)
  const plate = (name: string, color = true) => loader.picture(`./plates/${name}.webp`, { color, mips: true })
  const [fire, glow, lamp, moon, tint, mask, coals, wood, bump, charred, data] = await Promise.all([
    plate('fire'), plate('glow'), plate('lamp'), plate('moon'), plate('tint'), plate('mask', false), plate('coals'),
    loader.picture('./wood/wood.webp', { color: true }),
    loader.picture('./wood/wood-n.webp'),
    loader.picture('./wood/char.webp', { repeat: true }),
    loader.bytes('./wood/logs.bin'),
  ])
  for (const t of [wood, bump, charred]) sharper(kit, t)
  const scene = new Fireplace(kit, level, { fire, glow, lamp, moon, tint, mask, coals, wood, bump, charred }, models(kit, data))
  scene.warm(level.detail === 'high' ? 70 : 40)
  return scene
}

/** 斜著看也不糊 */
function sharper(kit: Kit, t: Tex) {
  const { gl } = kit
  const ext = gl.getExtension('EXT_texture_filter_anisotropic')
  if (!ext) return
  gl.bindTexture(gl.TEXTURE_2D, t.tex)
  gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4)
}

interface Header {
  name: string
  count: number
  faces: number
  lo: Vec
  hi: Vec
  length: number
  radius: number
  girth: number
}

/** `logs.bin`：WOOD、表頭長度、JSON，後面每根是頂點（一點 16 位元組）和三角形 */
function models(kit: Kit, data: ArrayBuffer): Fireplace['models'] {
  const view = new DataView(data)
  const size = view.getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, size))) as Header[]
  let at = 8 + size
  return head.map((h) => {
    const points = new Uint8Array(data, at, h.count * 16)
    at += h.count * 16
    const faces = new Uint16Array(data, at, h.faces * 3)
    at += h.faces * 6 + ((h.faces * 3) % 2) * 2
    const mesh = kit.mesh(points, 16, [{ size: 3, type: 'u16', at: 0 }, { size: 2, type: 'u16', at: 6 }, { size: 4, type: 'i8', at: 10 }], faces)
    return { mesh, lo: h.lo, hi: h.hi, kind: { name: h.name, length: h.length, radius: h.radius, girth: h.girth } }
  })
}

/** 火鉗：尖端在原點，往 +z 伸出去，旁邊有一個鉤 */
function poker(kit: Kit): Mesh {
  const points: number[] = []
  const faces: number[] = []
  const tube = (path: Vec[], radius: number[], n = 14) => {
    const base = points.length / 6
    path.forEach((p, i) => {
      const q = path[Math.min(path.length - 1, i + 1)], o = path[Math.max(0, i - 1)]
      const t = [q[0] - o[0], q[1] - o[1], q[2] - o[2]]
      const l = Math.hypot(...t) || 1
      const d = t.map((v) => v / l)
      const u0 = Math.abs(d[1]) < 0.9 ? [-d[2], 0, d[0]] : [1, 0, 0]
      const ul = Math.hypot(...u0) || 1
      const u = u0.map((v) => v / ul)
      const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]
      for (let k = 0; k <= n; k++) {
        const a = (k / n) * Math.PI * 2
        const c = [0, 1, 2].map((j) => Math.cos(a) * u[j] + Math.sin(a) * v[j])
        points.push(p[0] + c[0] * radius[i], p[1] + c[1] * radius[i], p[2] + c[2] * radius[i], ...c)
        if (i && k < n) {
          const s = base + i * (n + 1) + k
          faces.push(s - n - 1, s, s - n, s - n, s, s + 1)
        }
      }
    })
  }
  tube([[0, 0, 0], [0, 0, 0.008], [0, 0, 0.03], [0, 0, 0.07], [0, 0, 0.4], [0, 0, 1.6]], [0.0006, 0.0035, 0.0058, 0.0066, 0.0068, 0.0072])
  tube([[0, 0, 0.062], [0, 0.016, 0.052], [0, 0.03, 0.036], [0, 0.036, 0.018], [0, 0.037, 0.008]], [0.0056, 0.0054, 0.0046, 0.003, 0.0006])
  return kit.mesh(new Float32Array(points), 24, [{ size: 3, type: 'f32', at: 0 }, { size: 3, type: 'f32', at: 12 }], new Uint16Array(faces))
}

/** 把 +z 轉到 `d` 的方向 */
function aimed(d: Vec): number[] {
  const l = Math.hypot(...d)
  const z = d.map((v) => v / l)
  const x0 = [z[2], 0, -z[0]], xl = Math.hypot(...x0)
  const x = x0.map((v) => v / xl)
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
  return [...x, ...y, ...z]
}
