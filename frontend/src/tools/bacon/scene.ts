// 煎培根：物理（cook.ts）→ 油泡（foam.ts）→ 疊在 Blender 算好的早餐桌上（looks.ts、plates/），還有那雙筷子。
import type { Kit, Mesh, Multi, Shader, Target, Tex } from '../kit/scene/gl'
import { Loader } from '../kit/scene/load'
import { Post } from '../kit/scene/post'
import type { Level, Point, Scene, Setup } from '../kit/scene/Stage'
import { INNER, Kitchen, NODES, NU, NV, PAPER, PLATE, TABLE, type Lay, type Strip, type Vec } from './cook'
import { DROPS, dropRows, Foam, foamRows, ROW, wetOf } from './foam'
import * as looks from './looks'
import { AHEAD, AREAS, EYE, FAR, KNOB, MANY, PLATES, SPAN, UP } from './looks'

const FILES = import.meta.glob<string>(['./plates/*.webp', './strips/*.webp'], { eager: true, query: '?url&no-inline', import: 'default' })

export type Hour = 'morning' | 'evening'
/** 現在該做什麼 */
export type Hint = 'empty' | 'cold' | 'wait' | 'flip' | 'ready' | 'burning' | 'charcoal'
export type Noise = 'drop' | 'flip' | 'pop' | 'plate' | 'click' | 'crunch' | 'lift' | 'gas'

export interface Status {
  pan: number
  plate: number
  /** 火力（0～1） */
  heat: number
  hint: Hint
  /** 滋滋聲多大（0～1）、有多悶（水多的時候低沉） */
  sizzle: number
  wet: number
  /** 吃掉幾片了 */
  eaten: number
}

export interface Options {
  hour: Hour
  near: boolean
  /** 放著自己煎 */
  tend: boolean
}

/** 鍋子放得下幾片、盤子放得下幾片 */
export const ROOM = { pan: 5, plate: 6 }
export const HEATS = [0, 0.3, 0.55, 0.9] as const

const HOURS: Record<Hour, { sun: number; sky: Vec; lamp: Vec; flame: number; gain: number }> = {
  morning: { sun: 0.6, sky: [0.74, 0.76, 0.8], lamp: [0, 0, 0], flame: 0.13, gain: 0.72 },
  evening: { sun: 0, sky: [0.012, 0.018, 0.034], lamp: [1.05, 1, 0.92], flame: 0.07, gain: 3.3 },
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const ease = (from: number, to: number, dt: number, rate: number) => from + (to - from) * (1 - Math.exp(-dt * rate))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** 世界裡的一點 → 畫面（離鏡頭 FAR 的那個平面，公尺） */
const flat = ([x, y, z]: Vec): [number, number] => {
  const dx = x - EYE[0]
  const dy = y - EYE[1]
  const dz = z - EYE[2]
  const c = dy * AHEAD[1] + dz * AHEAD[2]
  return [(FAR * dx) / c, (FAR * (dy * UP[1] + dz * UP[2])) / c]
}
/** 畫面上的一點往下看，碰到高度 y 的地方 */
const drop = ([px, py]: [number, number], y: number): Vec => {
  const d = [px, AHEAD[1] * FAR + UP[1] * py, AHEAD[2] * FAR + UP[2] * py]
  const k = (y - EYE[1]) / d[1]
  return [EYE[0] + d[0] * k, y, EYE[2] + d[2] * k]
}

/** 砧板上最上面那一片在哪裡（跟 bacon.py 的 board 一樣） */
const STACK = { x: -0.219, y: -0.052, z: -0.312, angle: (58 * Math.PI) / 180 }
/** 旋鈕的正中央（畫面上） */
const DIAL: [number, number] = [(KNOB[0] + KNOB[2] / 2 - 0.5) * SPAN[0], (KNOB[1] + KNOB[3] / 2 - 0.5) * SPAN[1]]
/** 拿筷子的手（畫面外的右下角）、筷子休息的時候尖端在哪裡 */
const HAND: Vec = [0.36, 0.34, 0.72]
const REST: Vec = [0.26, 0.14, 0.52]
/** 蒸氣算哪一塊（畫面上：左下角、寬、高） */
const ZONE = [-0.24, -0.1, 0.48, 0.44] as const
const PILE = 512
/** 四片並排的位置，從中間開始放 */
const LANES = [0.0178, -0.0178, 0.0532, -0.0532]
/** 高度圖從哪裡算起 */
const BASES = { pan: 0, plate: PAPER }

type Job = { kind: 'flip' | 'take' | 'eat'; strip: Strip } | { kind: 'add' }
type Grab = { what: 'strip'; strip: Strip; node: number; x: number; y: number; at: [number, number]; carried: boolean; home: Strip['place'] | 'stack'; spot: Vec; angle: number } | { what: 'knob'; x: number; y: number; from: number; moved: boolean }

export class Breakfast implements Scene {
  onStatus: (s: Status) => void = () => {}
  onNoise: (kind: Noise, force: number, pan: number) => void = () => {}

  readonly kitchen = new Kitchen()
  private options: Options = { hour: 'morning', near: false, tend: false }
  private kit: Kit
  private post: Post
  private tex: Record<Picture, Tex>
  private shaders: Record<'env' | 'soften' | 'height' | 'shade' | 'strip' | 'base' | 'proxy' | 'flame' | 'bubble' | 'stick' | 'steam' | 'join' | 'splash', Shader>
  private meshes: { sheet: Mesh; coarse: Mesh; pan: Mesh; stick: Mesh }
  private foam: Foam
  private detail: Level['detail']

  private nodes = new Float32Array(NU * NV * MANY * 4)
  private cooked = new Float32Array(NU * NV * MANY * 4)
  private nodesTex: Tex
  private cookedTex: Tex
  private dots: Float32Array
  private dotsTex: Tex
  private splashes = new Float32Array(DROPS * 8)
  private splashTex: Tex
  private slots = new Map<Strip, number>()
  private env: [Target, Target]
  private envKey = ''
  private sh = new Float32Array(27)
  private piles: Record<'pan' | 'plate', { pile: Target; shade: Target; stale: number }>
  private steam: [Target, Target]
  private multi: Multi | null = null
  private flat: Target | null = null
  private joined: Target | null = null

  private size = { w: 1, h: 1 }
  private view = { x: 0, y: 0, w: 0.35, h: 0.22 }
  private zoom = 0
  private time = 0
  private light = { ...HOURS.morning, sky: [...HOURS.morning.sky] as Vec, lamp: [...HOURS.morning.lamp] as Vec }
  private gas = 0
  private turn = 0.55
  private greasy = 0

  private jobs: Job[] = []
  private busy: { job: Job; strip: Strip; node: number; t: number; going: boolean } | null = null
  private hand = { tip: [...REST] as Vec, open: 1, show: 0, shown: 0 }
  private grab: Grab | null = null
  private tell = 0
  private pops = 0
  private eaten = 0
  private rest = 0
  private feast = false

  constructor(kit: Kit, tex: Record<Picture, Tex>, level: Level) {
    this.kit = kit
    this.tex = tex
    this.detail = level.detail
    this.kitchen.fine = level.detail !== 'low'
    this.post = new Post(kit)
    const s = (name: string, frag: string, vert?: string) => kit.shader(name, frag, vert)
    this.shaders = {
      env: s('env', looks.ENV),
      soften: s('soften', looks.SOFTEN),
      height: s('height', looks.HEIGHT_FRAG, looks.HEIGHT_VERT),
      shade: s('shade', looks.SHADE),
      strip: s('strip', `#define FROTH ${level.detail === 'low' ? 0 : 1}\n${looks.STRIP_FRAG}`, looks.STRIP_VERT),
      base: s('base', looks.BASE),
      proxy: s('proxy', looks.PROXY_FRAG, looks.PROXY_VERT),
      flame: s('flame', looks.FLAME_FRAG, looks.FLAME_VERT),
      bubble: s('bubble', looks.BUBBLE_FRAG, looks.BUBBLE_VERT),
      stick: s('stick', looks.STICK_FRAG, looks.STICK_VERT),
      steam: s('steam', looks.STEAM),
      join: s('join', looks.JOIN),
      splash: s('splash', looks.SPLASH_FRAG, looks.SPLASH_VERT),
    }
    const fine = level.detail === 'low' ? [70, 11] : level.detail === 'medium' ? [100, 14] : [130, 18]
    this.meshes = { sheet: sheet(kit, fine[0], fine[1], true), coarse: sheet(kit, 60, 8, false), pan: pan(kit), stick: stick(kit) }
    this.foam = new Foam(level.detail === 'low' ? 640 : level.detail === 'medium' ? 1280 : 2048)
    const raw = { linear: false }
    this.nodesTex = kit.texture(NU, NV * MANY, 'full4', raw)
    this.cookedTex = kit.texture(NU, NV * MANY, 'full4', raw)
    this.dots = new Float32Array(ROW * this.foam.rows * 2 * 4)
    this.dotsTex = kit.texture(ROW, this.foam.rows * 2, 'full4', raw)
    this.splashTex = kit.texture(DROPS, 2, 'full4', raw)
    this.env = [kit.target(384, 256, 'half4'), kit.target(384, 256, 'half4')]
    const n = level.detail === 'low' ? PILE / 2 : PILE
    const area = () => ({ pile: kit.target(n, n, 'half4', { mips: true, depth: true }), shade: kit.target(n, n, 'rgba8'), stale: 2 })
    this.piles = { pan: area(), plate: area() }
    const fog = () => kit.target(192, 176, 'half1')
    this.steam = [fog(), fog()]
    this.kitchen.onLand = (strip, force) => {
      const x = this.kitchen.middle(strip)[0]
      if (strip.place === 'plate') this.onNoise('plate', force, x * 2.5)
      else this.onNoise(strip.flips ? 'flip' : 'drop', force * (0.35 + 0.65 * this.kitchen.hot), x * 2.5)
    }
  }

  // ───────────── 畫面 ─────────────

  setLevel(level: Level) {
    if (level.detail === this.detail) return
    this.detail = level.detail
    this.kitchen.fine = level.detail !== 'low'
    if (this.multi) this.resize(this.size.w, this.size.h)
  }

  resize(w: number, h: number) {
    const { kit } = this
    this.size = { w, h }
    this.multi?.drop()
    kit.drop(this.flat)
    kit.drop(this.joined)
    this.multi = kit.multi(w, h, this.detail === 'low' ? 2 : 4)
    this.flat = kit.target(w, h, 'half4')
    this.joined = kit.target(w, h, 'half4')
    this.post.resize(w, h)
    this.aim()
  }

  private aim() {
    const ratio = this.size.w / this.size.h
    const [W, H] = SPAN
    // 遠：砧板、鍋子、盤子都看得到；近：鍋子佔滿
    let w = ratio > 1.25 ? Math.min(W, 0.36 * ratio + 0.13) : Math.min(0.62, H * ratio)
    let x = 0.002
    let y = ratio > 1.25 ? 0.012 : 0.0
    const near = ratio > 1.25 ? Math.min(w, 0.27 * ratio) : Math.min(w, 0.335)
    const k = this.zoom * this.zoom * (3 - 2 * this.zoom)
    w += (near - w) * k
    const h = w / ratio
    x += (0 - x) * k
    y += (-0.004 - y) * k
    x = clamp(x, -W / 2 + w / 2, W / 2 - w / 2)
    y = h < H ? clamp(y, -H / 2 + h / 2, H / 2 - h / 2) : 0
    this.view = { x, y, w: w / 2, h: h / 2 }
  }

  private plane(p: Point): [number, number] {
    const { view } = this
    return [view.x + (p.x * 2 - 1) * view.w, view.y + (1 - p.y * 2) * view.h]
  }

  // ───────────── 操作 ─────────────

  set(options: Partial<Options>) {
    Object.assign(this.options, options)
  }

  setHeat(heat: number) {
    const was = this.kitchen.heat
    this.kitchen.heat = clamp(heat, 0, 1)
    if (was <= 0 && heat > 0) this.onNoise('gas', 1, 0)
    this.onStatus(this.status())
  }

  private count(place: Strip['place']) {
    return this.kitchen.strips.filter((s) => s.place === place).length
  }

  /** 已經排好要做的事也算進去 */
  private coming(kind: Job['kind']) {
    return this.jobs.filter((j) => j.kind === kind).length + (this.busy?.job.kind === kind ? 1 : 0)
  }

  /** 放一片 */
  add(): boolean {
    if (this.count('pan') + this.coming('add') >= ROOM.pan || this.kitchen.strips.length + this.coming('add') >= MANY) return false
    this.jobs.push({ kind: 'add' })
    return true
  }

  private asked(strip: Strip) {
    return this.busy?.strip === strip || this.jobs.some((j) => j.kind !== 'add' && j.strip === strip)
  }

  private ask(kind: 'flip' | 'take' | 'eat', strip: Strip) {
    if (!this.asked(strip)) this.jobs.push({ kind, strip })
  }

  /** 翻面：下面比上面熟的都翻；都差不多就全部翻 */
  flipAll() {
    const inPan = this.kitchen.strips.filter((s) => s.place === 'pan' && !s.lay)
    const need = inPan.filter((s) => {
      const [down, up] = this.kitchen.state(s)
      return down > up + 0.12
    })
    const list = need.length ? need : inPan
    // 從靠近使用者的開始
    list.sort((a, b) => this.kitchen.middle(b)[2] - this.kitchen.middle(a)[2])
    for (const s of list) this.ask('flip', s)
  }

  /** 起鍋：兩面都熟的全部夾走；都還沒熟就夾最熟的那一片 */
  takeOut() {
    const inPan = this.kitchen.strips.filter((s) => s.place === 'pan' && !s.lay && !this.asked(s))
    const ripe = (s: Strip) => Math.min(...this.kitchen.state(s))
    inPan.sort((a, b) => ripe(b) - ripe(a))
    const list = inPan.filter((s) => ripe(s) > 0.68)
    let room = ROOM.plate - this.count('plate') - this.coming('take')
    for (const s of list.length ? list : inPan.slice(0, 1)) if (room-- > 0) this.ask('take', s)
  }

  /** 吃一片 */
  eat() {
    const top = this.kitchen.strips.filter((s) => s.place === 'plate' && !s.lay && !this.asked(s)).sort((a, b) => b.order - a.order)[0]
    if (top) this.ask('eat', top)
  }

  /** 自動煎：金黃了翻面，起鍋一片就補一片（鍋子不會空，聲音才不會斷），盤子快滿了一次吃掉。一次做一件，中間停一下 */
  private chef(dt: number) {
    if (!this.options.tend || this.grab || this.busy || this.jobs.length) return
    this.rest -= dt
    if (this.rest > 0) return
    const { kitchen } = this
    const list = kitchen.strips.filter((s) => s.place === 'pan' && !s.lay && !s.turn)
    const ripe = list.find((s) => Math.min(...kitchen.state(s)) > 0.9)
    const golden = list.find((s) => {
      const [down, up] = kitchen.state(s)
      return down > 0.96 && down > up + 0.15
    })
    const plate = this.count('plate')
    if (plate > 4) this.feast = true
    else if (plate < 2) this.feast = false
    if (golden) this.ask('flip', golden)
    else if (kitchen.heat > 0 && this.count('pan') < 3) this.add()
    else if (ripe && plate < ROOM.plate) this.ask('take', ripe)
    else if (this.feast) this.eat()
    else return
    this.rest = 0.6 + Math.random() * 2.2
  }

  /** 鍋子裡哪個位置最空 */
  private space(): [number, number] {
    let best = 0
    let least = Infinity
    for (const z of LANES) {
      let n = 0
      for (const s of this.kitchen.strips) if (s.place === 'pan') for (let i = 0; i < NODES; i += 3) if (Math.abs(s.p[i * 3 + 2] - z) < 0.017) n++
      // 一樣空的話從中間開始放
      if (n < least - 4) {
        least = n
        best = z
      }
    }
    return [(Math.random() - 0.5) * 0.006, best]
  }

  /** 盤子上的第幾個位置：前四片並排，之後斜著疊上去 */
  private dish(): [number, number, number] {
    const n = this.count('plate')
    const tilt = n < 4 ? -0.36 : 0.62
    const off = n < 4 ? [-0.012, 0.018, -0.042, 0.046][n] : [-0.016, 0.02][n % 2]
    return [PLATE[0] - Math.sin(tilt) * off + (Math.random() - 0.5) * 0.008, PLATE[1] + Math.cos(tilt) * off, tilt + (Math.random() - 0.5) * 0.12]
  }

  private fresh(): Strip {
    const s = this.kitchen.make()
    this.kitchen.put(s, [STACK.x, STACK.y, STACK.z], STACK.angle)
    return s
  }

  /** 夾起來準備放下去的時候，頭尾要不要對調才不會轉一大圈 */
  private near(s: Strip, angle: number): number {
    const now = this.kitchen.angle(s)
    let d = (angle - now) % (Math.PI * 2)
    if (d > Math.PI) d -= Math.PI * 2
    if (d < -Math.PI) d += Math.PI * 2
    return Math.abs(d) > Math.PI / 2 ? angle + Math.PI : angle
  }

  /** 一件一件做：筷子先過去，夾到了再動 */
  private work(dt: number) {
    const { kitchen, hand } = this
    if (!this.busy && !(this.grab?.what === 'strip' && this.grab.carried)) {
      const job = this.jobs.shift()
      if (job) {
        const strip = job.kind === 'add' ? this.fresh() : job.strip
        if (kitchen.strips.includes(strip)) {
          const node = 3 * NU + (job.kind === 'add' ? 9 : 17 + Math.floor(Math.random() * 6))
          this.busy = { job, strip, node, t: 0, going: false }
        }
      }
    }
    const { busy } = this
    let goal: Vec = REST
    let open = 1
    hand.show = 0
    if (busy) {
      const { strip, node, job } = busy
      const k = node * 3
      goal = [strip.p[k], strip.p[k + 1], strip.p[k + 2]]
      hand.show = 1
      busy.t += dt
      if (!busy.going) {
        const far = Math.hypot(goal[0] - hand.tip[0], goal[1] - hand.tip[1], goal[2] - hand.tip[2])
        if (far < 0.006 || busy.t > 0.7) {
          busy.going = true
          this.begin(job, strip, node)
        }
      } else {
        open = 0
        const lay: Lay | null = strip.lay
        if (lay && lay.t > 0.93) open = 1
        if (strip.turn && strip.turn.t > 0.9) open = 1
        if (!strip.route && !strip.lay && !strip.turn) this.busy = null
      }
      if (strip.route && !strip.route.free) goal = [...strip.route.now]
    }
    const held = this.grab
    if (held?.what === 'strip' && held.carried && held.strip.route) {
      goal = [...held.strip.route.now]
      hand.show = 1
      open = 0
    }
    // 筷子追著目標；夾著東西的時候要跟緊
    const rate = open === 0 ? 60 : hand.show ? 17 : 6
    for (let i = 0; i < 3; i++) hand.tip[i] = ease(hand.tip[i], goal[i], dt, rate)
    hand.open = ease(hand.open, open, dt, 22)
    hand.shown = ease(hand.shown, hand.show, dt, hand.show ? 20 : 5)
  }

  private begin(job: Job, strip: Strip, node: number) {
    const { kitchen } = this
    if (job.kind === 'flip') {
      if (strip.place !== 'pan') return
      kitchen.flip(strip)
      this.onNoise('lift', 0.5, kitchen.middle(strip)[0] * 2.5)
      return
    }
    if (job.kind === 'add') {
      const [x, z] = this.space()
      kitchen.grab(strip, node, [
        { at: [STACK.x + 0.03, 0.12, STACK.z + 0.06], time: 0.42 },
        { at: [x - 0.045, 0.155, z * 0.8], time: 0.5 },
      ], {
        then: () => kitchen.lay(strip, 'pan', x, z, this.near(strip, (Math.random() - 0.5) * 0.12), 0.7),
      })
      this.onNoise('lift', 0.3, -0.5)
      return
    }
    if (job.kind === 'take') {
      const [x, z, angle] = this.dish()
      const [cx, , cz] = kitchen.middle(strip)
      kitchen.grab(strip, node, [
        { at: [cx * 0.8 + 0.02, 0.1, cz * 0.8 - 0.01], time: 0.4 },
        { at: [x, 0.03, z + 0.01], time: 0.55 },
      ], {
        then: () => kitchen.lay(strip, 'plate', x, z, this.near(strip, angle), 0.45),
      })
      this.onNoise('lift', 0.5, 0)
      return
    }
    const [cx, cy, cz] = kitchen.middle(strip)
    kitchen.grab(strip, node, [
      { at: [cx * 0.7, cy + 0.16, cz + 0.12], time: 0.4 },
      { at: [0.05, 0.3, 0.6], time: 0.45 },
    ], {
      then: () => this.gone(strip, true),
    })
    this.onNoise('lift', 0.3, 0.4)
  }

  private gone(strip: Strip, eaten: boolean) {
    this.kitchen.remove(strip)
    this.slots.delete(strip)
    if (!eaten) return
    this.eaten++
    this.onNoise('crunch', 0.35 + 0.65 * smooth(0.4, 1, Math.max(...this.kitchen.state(strip))), 0)
  }

  /** 按到什麼 */
  private hit(p: Point): { what: 'strip'; strip: Strip; node: number } | 'knob' | 'stack' | 'plate' | null {
    const at = this.plane(p)
    const wide = p.touch ? 1.45 : 1
    let best = 0.0125 * wide
    let found: { strip: Strip; node: number } | null = null
    for (const strip of [...this.kitchen.strips].sort((a, b) => b.order - a.order)) {
      if (strip.place === 'hand' || strip.lay) continue
      for (let i = 0; i < NODES; i++) {
        const [x, y] = flat([strip.p[i * 3], strip.p[i * 3 + 1], strip.p[i * 3 + 2]])
        const d = Math.hypot(x - at[0], y - at[1])
        // 疊在一起的時候選上面那一片
        if (d < best - (found && found.strip !== strip ? 0.006 : 0)) {
          best = d
          found = { strip, node: i }
        }
      }
    }
    if (found) return { what: 'strip', ...found }
    if (Math.hypot(at[0] - DIAL[0], at[1] - DIAL[1]) < 0.025 * wide) return 'knob'
    const near = (c: Vec, rx: number, ry: number) => {
      const [x, y] = flat(c)
      return ((at[0] - x) / rx) ** 2 + ((at[1] - y) / ry) ** 2 < 1
    }
    if (near([-0.262, STACK.y, -0.285], 0.105, 0.075)) return 'stack'
    if (near([PLATE[0], TABLE + 0.01, PLATE[1]], 0.1, 0.07)) return 'plate'
    return null
  }

  down(p: Point): boolean {
    const got = this.hit(p)
    const [x, y] = this.plane(p)
    if (got === null) return false
    if (got === 'knob') {
      this.grab = { what: 'knob', x, y, from: this.kitchen.heat, moved: false }
      return true
    }
    if (got === 'plate') return false
    if (got === 'stack') {
      if (this.kitchen.strips.length >= MANY || this.busy) {
        this.add()
        return false
      }
      const strip = this.fresh()
      this.grab = { what: 'strip', strip, node: 3 * NU + 9, x, y, at: [x, y], carried: false, home: 'stack', spot: [STACK.x, STACK.y, STACK.z], angle: STACK.angle }
      return true
    }
    if (this.asked(got.strip)) return false
    this.grab = { what: 'strip', strip: got.strip, node: got.node, x, y, at: [x, y], carried: false, home: got.strip.place, spot: this.kitchen.middle(got.strip), angle: this.kitchen.angle(got.strip) }
    return true
  }

  move(p: Point, held: boolean): string | void {
    const { grab } = this
    const at = this.plane(p)
    if (held && grab?.what === 'knob') {
      const by = (at[0] - grab.x + (at[1] - grab.y)) * 6.5
      if (Math.abs(by) > 0.03) grab.moved = true
      if (grab.moved) this.dial(clamp(grab.from + by, 0, 1))
      return 'grabbing'
    }
    if (held && grab?.what === 'strip') {
      if (!grab.carried) {
        if (Math.hypot(at[0] - grab.x, at[1] - grab.y) < (p.touch ? 0.014 : 0.008)) return 'grab'
        grab.carried = true
        // 夾住離邊邊遠一點的地方，才不會一直掉
        const i = clamp(grab.node % NU, 4, NU - 5)
        this.kitchen.grab(grab.strip, 3 * NU + i, [], { free: true })
        this.onNoise('lift', 0.4, at[0] * 2)
      }
      this.follow(at)
      return 'grabbing'
    }
    const got = this.hit(p)
    if (got === null) return
    if (got === 'plate') return
    return got === 'knob' ? 'grab' : 'pointer'
  }

  /** 拖著走的時候手在多高：鍋子上面要高過鍋邊 */
  private follow(at: [number, number]) {
    const { grab } = this
    if (grab?.what !== 'strip' || !grab.strip.route) return
    grab.at = at
    const high = 0.085
    const [x, , z] = drop(at, high * 0.6)
    grab.strip.route.stops = [{ at: [clamp(x, -0.36, 0.36), high, clamp(z, -0.4, 0.2)], time: 1 }]
  }

  private dial(heat: number) {
    const was = this.kitchen.heat
    this.setHeat(heat < 0.04 ? 0 : heat)
    if (Math.floor(was * 11) !== Math.floor(this.kitchen.heat * 11)) this.onNoise('click', 0.35, 0.3)
  }

  up() {
    const { grab, kitchen } = this
    this.grab = null
    if (!grab) return
    if (grab.what === 'knob') {
      // 沒有拖、只是點一下：換下一格火力
      if (!grab.moved) this.dial(HEATS[(HEATS.findIndex((h) => h > grab.from + 0.02) + HEATS.length) % HEATS.length])
      return
    }
    const { strip } = grab
    if (!grab.carried) {
      if (grab.home === 'stack') {
        this.gone(strip, false)
        this.add()
      } else if (grab.home === 'pan') this.ask('flip', strip)
      else this.ask('eat', strip)
      return
    }
    // 放在游標指的地方，不是手在空中的地方
    const [x, , z] = drop(grab.at, 0)
    const [px, , pz] = drop(grab.at, PAPER)
    if (Math.hypot(x, z) < 0.135 && (grab.home === 'pan' || this.count('pan') < ROOM.pan)) {
      // 太靠邊的往裡面收一點，兩頭才不會爬到鍋壁上
      const to = Math.max(...kitchen.state(strip)) > 0.4 ? 0.07 : 0.054
      const k = Math.min(1, to / Math.max(Math.hypot(x, z), 1e-6))
      const angle = grab.home === 'pan' ? grab.angle : (Math.random() - 0.5) * 0.16
      kitchen.lay(strip, 'pan', x * k * 0.6, z * k, this.near(strip, angle), 0.45)
    } else if (Math.hypot(px - PLATE[0], pz - PLATE[1]) < 0.13 && (grab.home === 'plate' || this.count('plate') < ROOM.plate)) {
      const [, , angle] = this.dish()
      kitchen.lay(strip, 'plate', PLATE[0] + clamp(px - PLATE[0], -0.03, 0.03), PLATE[1] + clamp(pz - PLATE[1], -0.045, 0.045), this.near(strip, angle), 0.4)
    } else if (grab.home === 'pan' || grab.home === 'plate') kitchen.lay(strip, grab.home, grab.spot[0], grab.spot[2], this.near(strip, grab.angle), 0.6)
    else {
      // 從砧板拿的，沒放進鍋子：放回去
      kitchen.grab(strip, strip.route?.node ?? 3 * NU + 9, [{ at: [STACK.x, STACK.y + 0.05, STACK.z], time: 0.4 }], { then: () => this.gone(strip, false) })
    }
  }

  /** 一打開就有幾片已經在鍋子裡滋滋響 */
  warm(count: number) {
    const { kitchen } = this
    for (let i = 0; i < count; i++) {
      const s = kitchen.make()
      kitchen.put(s, [(Math.random() - 0.5) * 0.006, 0.0016, LANES[i]], (Math.random() - 0.5) * 0.1)
      s.place = 'pan'
      s.order = i + 1
    }
    kitchen.speed = 5
    for (let i = 0; i < 90; i++) {
      kitchen.step(1 / 60)
      this.foam.step(kitchen, 1 / 60)
    }
    kitchen.speed = 1
  }

  // ───────────── 每一格 ─────────────

  private life(dt: number) {
    const { kitchen, options, light } = this
    this.time += dt
    this.zoom += clamp((options.near ? 1 : 0) - this.zoom, -dt * 1.5, dt * 1.5)
    this.aim()
    const want = HOURS[options.hour]
    for (const k of ['sun', 'flame', 'gain'] as const) light[k] = ease(light[k], want[k], dt, k === 'gain' ? 1.6 : 2)
    for (const k of ['sky', 'lamp'] as const) for (let i = 0; i < 3; i++) light[k][i] = ease(light[k][i], want[k][i], dt, 2)

    this.chef(dt)
    this.work(dt)
    const { grab } = this
    if (grab?.what === 'strip' && grab.carried && grab.strip.route) {
      const r = grab.strip.route
      const to = r.stops[0]?.at
      if (to) for (let i = 0; i < 3; i++) r.now[i] = ease(r.now[i], to[i], dt, 16)
    }
    kitchen.step(dt)
    this.foam.step(kitchen, dt)
    this.gas = ease(this.gas, kitchen.heat > 0 ? 0.22 + 0.78 * kitchen.heat : 0, dt, 9)
    this.turn = ease(this.turn, kitchen.heat, dt, 18)

    // 盤子上的紙巾慢慢吸油
    const plate = kitchen.strips.filter((s) => s.place === 'plate')
    this.greasy = ease(this.greasy, plate.length ? 1 : 0, dt, plate.length ? 0.5 : 0.12)

    this.tell += dt
    const now = this.status()
    this.pops += dt * now.sizzle * 5 * Math.random()
    if (this.pops > 1) {
      this.pops = 0
      this.onNoise('pop', 0.25 + 0.75 * Math.random() ** 2, (Math.random() - 0.5) * 0.7)
    }
    if (this.tell > 0.2) {
      this.tell = 0
      this.onStatus(now)
    }
  }

  status(): Status {
    const { kitchen } = this
    const inPan = kitchen.strips.filter((s) => s.place === 'pan')
    let fizz = 0
    let wet = 0
    let hint: Hint = inPan.length ? (kitchen.heat > 0 || kitchen.hot > 0.2 ? 'wait' : 'cold') : 'empty'
    const rank: Record<Hint, number> = { empty: 0, cold: 1, wait: 1, flip: 2, ready: 3, burning: 4, charcoal: 5 }
    for (const s of inPan) {
      const [down, up] = kitchen.state(s)
      const w = wetOf(s)
      const most = Math.max(down, up)
      fizz += (0.25 + 0.75 * w) * (1 + 1.6 * s.shock) * (s.turn || s.lay ? 0.35 : 1)
      wet += w / inPan.length
      const h: Hint = most > 1.75 ? 'charcoal' : most > 1.32 ? 'burning' : Math.min(down, up) > 0.78 ? 'ready' : down > 0.74 && up < 0.74 ? 'flip' : 'wait'
      if (rank[h] > rank[hint]) hint = h
    }
    return { pan: inPan.length, plate: this.count('plate'), heat: kitchen.heat, hint, sizzle: clamp((1 - Math.exp(-fizz * 0.75)) * kitchen.hot ** 1.1 * 1.25, 0, 1), wet, eaten: this.eaten }
  }

  private upload() {
    const { gl } = this.kit
    const { nodes, cooked, slots } = this
    for (const s of this.kitchen.strips)
      if (!slots.has(s)) {
        const used = new Set(slots.values())
        let free = 0
        while (used.has(free)) free++
        slots.set(s, free)
      }
    for (const [s, slot] of slots) {
      const from = slot * NODES * 4
      for (let i = 0; i < NODES; i++) {
        const k = from + i * 4
        nodes[k] = s.p[i * 3]
        nodes[k + 1] = s.p[i * 3 + 1]
        nodes[k + 2] = s.p[i * 3 + 2]
        cooked[k] = s.done[i * 2]
        cooked[k + 1] = s.done[i * 2 + 1]
        cooked[k + 2] = s.wet[i]
        cooked[k + 3] = s.touch[i]
      }
    }
    const put = (t: Tex, data: Float32Array) => {
      gl.bindTexture(gl.TEXTURE_2D, t.tex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, t.width, t.height, gl.RGBA, gl.FLOAT, data)
    }
    put(this.nodesTex, nodes)
    put(this.cookedTex, cooked)
    put(this.dotsTex, foamRows(this.foam, this.dots))
    put(this.splashTex, dropRows(this.foam.drops, this.splashes))
  }

  /** 房間的光變了才重算反射和打光 */
  private room() {
    const { kit, light, tex, shaders } = this
    const key = [light.sun, ...light.sky, ...light.lamp].map((v) => v.toFixed(3)).join()
    if (key === this.envKey) return
    this.envKey = key
    const { env, sh } = PLATES
    const [to, spare] = this.env
    const times = (v: Vec, k: number) => v.map((x) => x * k)
    kit.fill(shaders.env, to, { sky: tex['probe-sky'], lamp: tex['probe-lamp'], sun: tex['probe-sun'], skyLight: times(light.sky, env.sky), lampLight: times(light.lamp, env.lamp), sunLight: times([1, 1, 1], light.sun * env.sun) }, undefined, [0, 0, 256, 256])
    const { gl } = kit
    for (let level = 1; level <= 5; level++) {
      const n = 256 >> level
      const y = 256 - (256 >> (level - 1))
      kit.fill(shaders.soften, spare, { from: to, level }, undefined, [256, y, n, n])
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, spare.fbo)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo)
      gl.blitFramebuffer(256, y, 256 + n, y + n, 256, y, 256 + n, y + n, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    }
    for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) this.sh[i * 3 + c] = sh.sun[i][c] * light.sun + sh.sky[i][c] * light.sky[c] + sh.lamp[i][c] * light.lamp[c]
  }

  /** 從正上方看：培根疊多高、影子落在哪裡 */
  private heights() {
    const { kit, shaders, piles, meshes, tex } = this
    const { gl } = kit
    for (const place of ['pan', 'plate'] as const) {
      const a = piles[place]
      const list = this.kitchen.strips.filter((s) => (s.place === place && !s.lay && !s.turn) || (s.place === place && this.kitchen.middle(s)[1] < 0.012))
      // 盤子上的東西不會動，畫一次就好
      if (place === 'plate') {
        const moving = list.some((s) => s.still < 1.2)
        a.stale = moving ? 2 : a.stale - 1
        if (a.stale < 0 && this.plateKey === list.length) continue
        this.plateKey = list.length
      }
      kit.bind(a.pile)
      gl.clearColor(0, 0, 0, 0)
      gl.depthMask(true)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST)
      gl.depthFunc(gl.LEQUAL)
      gl.disable(gl.BLEND)
      for (const s of list) kit.draw(shaders.height, meshes.coarse, { nodes: this.nodesTex, cooked: this.cookedTex, crisp: tex.crisp, slot: this.slots.get(s)!, flip: s.mirror ? 1 : 0, seed: s.id * 0.37, area: AREAS[place], base: BASES[place] })
      gl.bindTexture(gl.TEXTURE_2D, a.pile.tex)
      gl.generateMipmap(gl.TEXTURE_2D)
      kit.fill(shaders.shade, a.shade, { pile: a.pile, area: AREAS[place], base: BASES[place] })
    }
  }
  private plateKey = -1

  private vapor(dt: number) {
    const { kitchen, kit, shaders } = this
    const pots = new Float32Array(24 * 4)
    let count = 0
    for (const s of kitchen.strips) {
      if (s.place !== 'pan' || count > 19) continue
      const w = wetOf(s)
      const burnt = Math.max(0, Math.max(...kitchen.state(s)) - 1.25)
      const force = kitchen.hot * (0.35 + 1.1 * w + 2.4 * s.shock + burnt * 4)
      for (const i of [5, 13, 22, 31]) {
        const k = (3 * NU + i) * 3
        const [x, y] = flat([s.p[k], s.p[k + 1] + 0.004, s.p[k + 2]])
        pots.set([x, y, force * 1.5, 0], count++ * 4)
      }
    }
    const [from, to] = this.steam
    kit.fill(shaders.steam, to, { from, crisp: this.tex.crisp, dt: Math.min(dt, 0.05), time: this.time % 1000, zone: ZONE, pots, count })
    this.steam = [to, from]
  }

  frame(dt: number) {
    this.life(dt)
    this.upload()
    const { kit, shaders, tex, view, light, meshes, kitchen, size, piles, hand } = this
    const { gl } = kit
    this.room()
    this.heights()
    this.vapor(dt)

    const multi = this.multi!
    const time = this.time % 1000
    const box = [view.x, view.y, view.w, view.h]
    const sunLight = PLATES.sunLight.map((v) => v * light.sun)
    const lit = { view: box, sh: this.sh, env: this.env[0], sunLight }
    // 兩根筷子：尖端隔著培根一上一下
    const gap = 0.0016 + hand.open * 0.006
    const tips = [-1, 1].map((k) => [hand.tip[0] + k * 0.001, hand.tip[1] + k * gap, hand.tip[2], hand.shown])
    const ends = [-1, 1].map((k) => [HAND[0] + hand.tip[0] * 0.35 + k * 0.026, HAND[1] + k * 0.014, HAND[2] + hand.tip[2] * 0.2, 0])
    const sticks = { stickA: tips.flat(), stickB: ends.flat() }
    const flick = 1 + 0.05 * Math.sin(time * 23) + 0.04 * Math.sin(time * 37 + 1)
    const fire = light.flame * this.gas ** 1.3 * flick

    kit.fill(shaders.base, multi, {
      ...lit,
      ...sticks,
      sun: tex.sun,
      sky: tex.sky,
      lamp: tex.lamp,
      flame: tex.flame,
      mask: tex.mask,
      knob: tex.knob,
      crisp: tex.crisp,
      pile: piles.pan.pile,
      shade: piles.pan.shade,
      pileB: piles.plate.pile,
      shadeB: piles.plate.shade,
      area: AREAS.pan,
      skyW: light.sky,
      lampW: light.lamp,
      flameW: [fire, fire, fire],
      oil: kitchen.oil,
      crumbs: kitchen.crumbs,
      hot: kitchen.hot,
      time,
      turn: (((this.turn * 264 - 132) / 360) % 1) + (this.turn < 0.5 ? 1 : 0),
      greasy: this.greasy,
    })

    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.BLEND)
    gl.colorMask(false, false, false, false)
    kit.draw(shaders.proxy, meshes.pan, { view: box })
    gl.colorMask(true, true, true, true)

    for (const s of kitchen.strips) {
      const m = kitchen.middle(s)
      const place = s.place === 'plate' || (s.place === 'hand' && Math.hypot(m[0] - PLATE[0], m[2] - PLATE[1]) < Math.hypot(m[0], m[2])) ? 'plate' : 'pan'
      kit.draw(shaders.strip, meshes.sheet, {
        ...lit,
        ...sticks,
        nodes: this.nodesTex,
        cooked: this.cookedTex,
        crisp: tex.crisp,
        raw: tex.raw,
        data: tex.data,
        pile: piles[place].pile,
        shade: piles[place].shade,
        area: AREAS[place],
        base: BASES[place],
        slot: this.slots.get(s)!,
        row: s.kind,
        flip: s.mirror ? 1 : 0,
        seed: s.id * 0.37,
        time,
        hot: kitchen.hot,
      })
    }
    if (hand.shown > 0.02) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      kit.draw(shaders.stick, meshes.stick, { ...lit, ...sticks, crisp: tex.crisp, show: Math.min(1, hand.shown * 1.4) }, 2)
    }

    gl.depthMask(false)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    if (this.gas > 0.02) kit.many(shaders.flame, multi, { view: box, time, gas: this.gas, bright: 1.1 / light.gain }, 24, 36)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    kit.many(shaders.bubble, multi, { ...lit, dots: this.dotsTex }, 4, this.foam.count)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.depthMask(true)

    const plain = this.flat!
    const joined = this.joined!
    kit.resolve(multi, plain)
    const burnt = kitchen.strips.reduce((n, s) => (s.place === 'pan' ? Math.max(n, ...kitchen.state(s)) : n), 0)
    kit.fill(shaders.join, joined, { ...lit, scene: plain, steam: this.steam[0], zone: ZONE, smoke: smooth(1.2, 1.7, burnt) })
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    kit.many(shaders.splash, joined, { ...lit, drops: this.splashTex, px: [2 / size.w, 2 / size.h] }, 4, DROPS)
    gl.disable(gl.BLEND)
    const g = light.gain
    this.post.run(joined, null, time, { bloom: 0.07, knee: 0.95, vignette: 0.34, noise: 0.015, gain: [g, g, g] })
  }
}

// ───────────── 模型 ─────────────

/** 一片培根的格子：靠近邊緣排密一點，圓角才圓。`both`：上下兩面 */
function sheet(kit: Kit, nu: number, nv: number, both: boolean): Mesh {
  const line = (n: number, rim: number) => {
    const inner = Array.from({ length: n + 1 }, (_, i) => rim + ((1 - 2 * rim) * i) / n)
    return [0, rim * 0.12, rim * 0.45, ...inner, 1 - rim * 0.45, 1 - rim * 0.12, 1]
  }
  const u = line(nu, 0.0013 / 0.2)
  const v = line(nv, 0.0013 / 0.038)
  const at: number[] = []
  const index: number[] = []
  for (const side of both ? [1, -1] : [1]) {
    const first = at.length / 3
    for (const y of v) for (const x of u) at.push(x, y, side)
    for (let j = 0; j + 1 < v.length; j++)
      for (let i = 0; i + 1 < u.length; i++) {
        const a = first + j * u.length + i
        index.push(a, a + 1, a + u.length, a + 1, a + u.length + 1, a + u.length)
      }
  }
  return kit.mesh(new Float32Array(at), 12, [{ size: 3, type: 'f32', at: 0 }], new Uint16Array(index))
}

/** 只用來擋東西的鍋子：比真的往外、往下一點點，才不會跟貼著鍋底的培根打架 */
function pan(kit: Kit): Mesh {
  const ring = [...INNER.map(([r, y]) => [r + (y > 0 ? 0.0012 : 0), y - 0.0022]), [0.1345, 0.0445], [0.1268, 0.012], [0.1165, -0.0036], [0.11, -0.005], [0, -0.005]]
  const n = 96
  const at: number[] = []
  const index: number[] = []
  for (const [r, y] of ring) for (let i = 0; i < n; i++) at.push(r * Math.cos((i / n) * Math.PI * 2), y, r * Math.sin((i / n) * Math.PI * 2))
  for (let j = 0; j + 1 < ring.length; j++)
    for (let i = 0; i < n; i++) {
      const a = j * n + i
      const b = j * n + ((i + 1) % n)
      index.push(a, b, a + n, b, b + n, a + n)
    }
  return kit.mesh(new Float32Array(at), 12, [{ size: 3, type: 'f32', at: 0 }], new Uint16Array(index))
}

/** 一根筷子：圓的，尖端收起來 */
function stick(kit: Kit): Mesh {
  const n = 16
  const rows = [-0.004, 0, 0.004, 0.02, 0.1, 0.25, 0.5, 0.75, 1]
  const at: number[] = []
  const index: number[] = []
  rows.forEach((t, j) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const k = j === 0 ? 0 : j === 1 ? 0.72 : 1
      at.push(Math.cos(a) * k, Math.sin(a) * k, t)
    }
    if (!j) return
    for (let i = 0; i < n; i++) {
      const a = (j - 1) * n + i
      const b = (j - 1) * n + ((i + 1) % n)
      index.push(a, b, a + n, b, b + n, a + n)
    }
  })
  return kit.mesh(new Float32Array(at), 12, [{ size: 3, type: 'f32', at: 0 }], new Uint16Array(index))
}

const PICTURES = ['sun', 'sky', 'lamp', 'flame', 'mask', 'knob', 'probe-sun', 'probe-sky', 'probe-lamp', 'raw', 'data', 'crisp'] as const
type Picture = (typeof PICTURES)[number]

export async function createBacon({ kit, level, signal, progress }: Setup): Promise<Breakfast> {
  const load = new Loader(kit, FILES, signal, progress)
  const plain = new Set<Picture>(['mask', 'data', 'crisp'])
  const strips = new Set<Picture>(['raw', 'data', 'crisp'])
  const got = await Promise.all(
    PICTURES.map((n) =>
      load.picture(`./${strips.has(n) ? 'strips' : 'plates'}/${n}.webp`, { color: !plain.has(n), repeat: n === 'crisp', mips: n !== 'knob' && !n.startsWith('probe') }),
    ),
  )
  const scene = new Breakfast(kit, Object.fromEntries(PICTURES.map((n, i) => [n, got[i]])) as Record<Picture, Tex>, level)
  scene.warm(3)
  return scene
}
