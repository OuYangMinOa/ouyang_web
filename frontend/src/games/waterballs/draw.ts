/**
 * 水球大戰的畫面。規則都在伺服器；這裡把收到的事件和位置畫出來，並且：
 * - 把每個人往前推算到「現在按的鍵送到伺服器的那一刻」：自己照按鍵紀錄走、別人照他最後的方向走，
 *   走法和伺服器一樣（walk.ts）。對不上的一點點差距慢慢補（`ex`、`ey`）。
 * - 自己放的水球先畫出來（`pending`），不等伺服器回應。
 * - 地板、石頭、箱子畫在一張底圖上，箱子破了或漲潮時才重畫。
 */

import {
  calmMotion,
  clamp,
  darker,
  fade,
  inkOn,
  lighter,
  mix,
  SEAT_COLORS,
  type StageSize,
} from '../shared/stage'
import type { ClockSync } from '../shared/clock'
import {
  CRATE,
  dirOf,
  F_SAFE,
  F_TRAP,
  faceOf,
  FLOOR,
  FUSE,
  ITEMS,
  ROCK,
  SLIDE,
  speedOf,
  WATER,
  type BalloonWire,
  type BallsEvent,
  type BallsView,
  type Dir,
  type Stats,
} from './types'
import { DIRS, spiral, walk, type Cell, type Point } from './walk'

export const COLORS = [
  ...SEAT_COLORS,
  'toon-white',
  'toon-ink',
  'wb-sand-a',
  'wb-sand-b',
  'wb-rock',
  'wb-crate',
  'wb-crate-edge',
  'wb-water',
  'wb-foam',
  'wb-skin',
  'accent',
  'on-accent',
  'ok',
  'danger',
  'td-gold',
  'surface',
  'text-h',
] as const
export type Palette = Record<(typeof COLORS)[number], string>

export type Sound =
  | 'count'
  | 'go'
  | 'drop'
  | 'burst'
  | 'crate'
  | 'take'
  | 'trap'
  | 'tap'
  | 'free'
  | 'kick'
  | 'out'
  | 'ko'
  | 'tide'
  | 'round'
  | 'win'
  | 'lose'

export type Frame = {
  view: BallsView
  now: number
  dt: number
  names: string[]
  colors: Palette
  font: string
  /** 困住時的提示要寫按鍵還是用手點 */
  touch: boolean
  play: (sound: Sound) => void
}

type Trap = { until: number; taps: number; need: number }
type Body = {
  x: number
  y: number
  flags: number
  at: number
  ex: number
  ey: number
  alive: boolean
  trap: Trap | null
  stats: Stats
  /** 走路的步伐 */
  gait: number
}
type Balloon = { id: number; owner: number; x: number; y: number; range: number; burst: number; slide: number; at: number; born: number }
type Splash = { x: number; y: number; arms: number[]; at: number; owner: number }
type Drop = { x: number; y: number; vx: number; vy: number; z: number; vz: number; life: number; span: number; size: number; color: string }
type Pop = { x: number; y: number; text: string; color: string; life: number; big?: boolean }

const TAU = Math.PI * 2
const BLEND = 80
/** 地圖四周留多寬（格） */
const RIM = 0.45

export class Scene {
  private key = ''
  private seen: BallsView | null = null
  private w = 13
  private h = 11
  private tiles: number[] = []
  private items = new Map<number, { kind: number; born: number }>()
  private balloons = new Map<number, Balloon>()
  private pending: { x: number; y: number; until: number } | null = null
  private splashes: Splash[] = []
  private bodies: Body[] = []
  private order: Cell[] = []
  private tide: [number, number, number] | null = null
  private wet = 0
  private warned = false
  private at = 0
  private keys: { at: number; dir: Dir }[] = []
  private drops: Drop[] = []
  private pops: Pop[] = []
  private shake = 0
  private count = 0
  private goAt: number | null = null
  private endKey = ''
  private endAt = 0
  private teams = false
  private you: number | null = null
  private s = 30
  private ox = 0
  private oy = 0
  private size: StageSize = { w: 1, h: 1 }
  private base = document.createElement('canvas')
  private baseKey: unknown[] = []
  private paints = 0
  private readonly clock: ClockSync

  constructor(clock: ClockSync) {
    this.clock = clock
  }

  private ahead(now: number): number {
    return this.clock.now(now) + this.clock.rtt / 2
  }

  steer(dir: Dir, now: number) {
    this.keys.push({ at: this.ahead(now), dir })
    if (this.keys.length > 60) this.keys.splice(0, 30)
  }

  /** 自己按了放水球：可以放的話先畫出來 */
  dropped(now: number) {
    const me = this.you === null ? undefined : this.bodies[this.you]
    if (!me?.alive || me.trap || this.you === null) return
    const [x, y] = this.project(this.you, me, now).map(Math.floor)
    const mine = [...this.balloons.values()].filter((b) => b.owner === this.you).length
    if (mine < me.stats[0] && this.open(x, y, now)) this.pending = { x, y, until: now + 450 }
  }

  get trapped(): boolean {
    return this.you !== null && Boolean(this.bodies[this.you]?.trap)
  }

  // ---- 地圖 ----

  private cell(x: number, y: number): number {
    return y * this.w + x
  }

  /** 走不走得過去（和伺服器的 `open` 一樣） */
  private open(x: number, y: number, now: number): boolean {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || this.tiles[this.cell(x, y)] !== FLOOR) return false
    if (this.pending && this.pending.x === x && this.pending.y === y) return false
    for (const b of this.balloons.values()) {
      const [bx, by] = this.balloonAt(b, now)
      if (Math.floor(bx) === x && Math.floor(by) === y) return false
    }
    return true
  }

  /** 水球現在在哪；被踢的照速度往前滑，滑到過不去的地方為止 */
  private balloonAt(b: Balloon, now: number): Point {
    if (b.slide === 0) return [b.x, b.y]
    const [dx, dy] = DIRS[b.slide]
    let left = (SLIDE * Math.max(0, this.clock.now(now) - b.at)) / 1000
    let [x, y] = [b.x, b.y]
    while (left > 0) {
      const [cx, cy] = [Math.floor(x), Math.floor(y)]
      const [nx, ny] = [cx + dx, cy + dy]
      const inside = nx >= 0 && ny >= 0 && nx < this.w && ny < this.h
      const gap = (cx + 0.5 - x) * dx + (cy + 0.5 - y) * dy
      if (!inside || this.tiles[this.cell(nx, ny)] !== FLOOR) {
        const m = clamp(gap, 0, left)
        return [x + dx * m, y + dy * m]
      }
      const m = Math.min(left, gap > 0 ? gap : 1)
      x += dx * m
      y += dy * m
      left -= m
    }
    return [x, y]
  }

  // ---- 伺服器送來的 ----

  private load(view: BallsView, now: number) {
    if (view === this.seen) return
    this.seen = view
    const key = `${view.game}-${view.round}`
    const fresh = key !== this.key
    this.you = view.you
    this.teams = view.options.teams
    if (fresh) {
      this.key = key
      this.w = view.w
      this.h = view.h
      this.order = spiral(view.w, view.h)
      this.splashes = []
      this.drops = []
      this.pops = []
      this.pending = null
      this.count = 0
      this.warned = false
    }
    this.tiles = [...view.tiles]
    this.tide = view.tide
    this.wet = view.tide?.[2] ?? 0
    this.paints += 1
    this.items = new Map(
      view.items.map(([x, y, kind]) => {
        const at = this.cell(x, y)
        return [at, { kind, born: fresh ? -1e9 : (this.items.get(at)?.born ?? now) }]
      }),
    )
    const old = this.balloons
    this.balloons = new Map(
      view.balloons.map((b) => {
        const known = old.get(b[0])
        return [b[0], known && known.slide === b[6] ? known : this.balloon(b, view.at, now)]
      }),
    )
    const jump = fresh || Math.abs(view.at - this.at) > 250
    this.bodies = view.bodies.map((wire, seat) => {
      const was = this.bodies[seat]
      const keep = !jump && was
      return {
        x: keep ? was.x : (wire?.[0] ?? was?.x ?? 0),
        y: keep ? was.y : (wire?.[1] ?? was?.y ?? 0),
        flags: keep ? was.flags : (wire?.[2] ?? 0),
        at: keep ? was.at : view.at,
        ex: keep ? was.ex : 0,
        ey: keep ? was.ey : 0,
        alive: view.seats[seat].alive,
        trap: view.seats[seat].trap,
        stats: view.seats[seat].stats,
        gait: was?.gait ?? 0,
      }
    })
    if (jump) this.at = view.at
  }

  private balloon([id, owner, x, y, range, burst, slide]: BalloonWire, at: number, now: number): Balloon {
    return { id, owner, x, y, range, burst, slide, at, born: now }
  }

  event(e: BallsEvent, now: number, play: (s: Sound) => void) {
    if (!this.seen) return
    if (e.type === 'tick') this.tick(e, now)
    else if (e.type === 'drop') {
      const b = this.balloon(e.b, this.clock.now(now), now)
      this.balloons.set(b.id, b)
      if (b.owner === this.you) this.pending = null
      play('drop')
    } else if (e.type === 'slide') {
      const known = this.balloons.get(e.b[0])
      this.balloons.set(e.b[0], { ...this.balloon(e.b, e.at, now), born: known?.born ?? now })
      if (e.seat !== null) play('kick')
    } else if (e.type === 'burst') this.burst(e, now, play)
    else if (e.type === 'take') {
      this.items.delete(this.cell(e.x, e.y))
      const body = this.bodies[e.seat]
      if (body) body.stats = e.stats
      if (e.seat === this.you) {
        play('take')
        this.pops.push({ x: e.x + 0.5, y: e.y, text: ITEMS[e.kind].name, color: 'ok', life: 0 })
      }
    } else if (e.type === 'trap') {
      const body = this.bodies[e.seat]
      if (!body) return
      body.trap = { until: e.until, taps: 0, need: e.need }
      play('trap')
      if (e.seat === this.you) this.shake = 5
    } else if (e.type === 'tap') {
      const trap = this.bodies[e.seat]?.trap
      if (trap) trap.taps = e.taps
      if (e.seat === this.you) play('tap')
    } else if (e.type === 'free') {
      const body = this.bodies[e.seat]
      if (!body) return
      body.trap = null
      this.spray(body.x, body.y, 16, 2.4, this.color(e.seat))
      this.pops.push({ x: body.x, y: body.y - 0.5, text: e.by === e.seat ? '掙脫！' : '得救了！', color: 'ok', life: 0 })
      play('free')
    } else if (e.type === 'out') this.out(e, now, play)
  }

  private tick(e: Extract<BallsEvent, { type: 'tick' }>, now: number) {
    if (e.at <= this.at) return
    this.at = e.at
    e.p.forEach((wire, seat) => {
      const b = this.bodies[seat]
      if (!b || !wire) return
      const before = this.project(seat, b, now)
      ;[b.x, b.y, b.flags] = wire
      b.at = e.at
      const after = this.project(seat, b, now)
      b.ex += before[0] - after[0]
      b.ey += before[1] - after[1]
      if (Math.hypot(b.ex, b.ey) > 0.9) b.ex = b.ey = 0
    })
  }

  private burst(e: Extract<BallsEvent, { type: 'burst' }>, now: number, play: (s: Sound) => void) {
    for (const [id, x, y, up, right, down, left, owner] of e.b) {
      this.balloons.delete(id)
      this.splashes.push({ x, y, arms: [up, right, down, left], at: now, owner })
      this.spray(x + 0.5, y + 0.5, 12, 4)
    }
    for (const [x, y] of e.crates) {
      this.tiles[this.cell(x, y)] = FLOOR
      this.chips(x + 0.5, y + 0.5)
    }
    for (const [x, y] of e.lost) this.items.delete(this.cell(x, y))
    for (const [x, y, kind] of e.loot) this.items.set(this.cell(x, y), { kind, born: now })
    if (e.crates.length > 0) {
      this.paints += 1
      play('crate')
    }
    this.shake = Math.max(this.shake, Math.min(6, 1.5 + e.b.length))
    play('burst')
  }

  private out(e: Extract<BallsEvent, { type: 'out' }>, now: number, play: (s: Sound) => void) {
    const body = this.bodies[e.seat]
    if (!body) return
    body.alive = false
    body.trap = null
    this.spray(e.x, e.y, 30, 5, this.color(e.seat))
    for (const [x, y, kind] of e.loot) this.items.set(this.cell(x, y), { kind, born: now })
    const text = e.how === 'pop' ? '啵！' : e.how === 'drown' ? '咕嚕咕嚕…' : '被沖走了！'
    this.pops.push({ x: e.x, y: e.y - 0.4, text, color: 'danger', life: 0 })
    if (e.by !== null && e.by === this.you) this.pops.push({ x: e.x, y: e.y - 1.1, text: '淘汰 +1', color: 'ok', life: 0 })
    if (e.seat === this.you) {
      this.shake = 10
      play('out')
    } else play('ko')
  }

  // ---- 推算 ----

  private project(seat: number, b: Body, now: number): Point {
    if (b.trap || (b.flags & F_TRAP) !== 0 || !b.alive || this.seen?.stage !== 'play') return [b.x, b.y]
    const v = speedOf(b.stats[2]) / 1000
    const end = clamp(this.ahead(now), b.at, b.at + 260)
    const open = (x: number, y: number) => this.open(x, y, now)
    if (seat !== this.you) return walk(open, [b.x, b.y], dirOf(b.flags), v * (end - b.at))
    // 自己：照按鍵紀錄一段一段走
    let at: Point = [b.x, b.y]
    let t = b.at
    let dir = dirOf(b.flags)
    for (const k of this.keys) {
      if (k.at <= t) {
        dir = k.dir
        continue
      }
      if (k.at >= end) break
      at = walk(open, at, dir, v * (k.at - t))
      t = k.at
      dir = k.dir
    }
    return walk(open, at, dir, v * (end - t))
  }

  private facing(seat: number, b: Body): Dir {
    if (seat === this.you) {
      const last = this.keys.at(-1)
      if (last && last.dir !== 0) return last.dir
    }
    return dirOf(b.flags) || faceOf(b.flags) || 3
  }

  private color(seat: number): string {
    const team = this.seen?.seats[seat]?.team ?? seat
    return this.palette?.[SEAT_COLORS[(this.teams ? team : seat) % 8]] ?? '#888888'
  }
  private palette: Palette | null = null

  // ---- 畫 ----

  private px(x: number): number {
    return this.ox + x * this.s
  }
  private py(y: number): number {
    return this.oy + y * this.s
  }

  draw(ctx: CanvasRenderingContext2D, size: StageSize, f: Frame) {
    const { view, colors: c, dt, now, play } = f
    this.palette = c
    this.load(view, now)
    this.size = size
    this.s = Math.min(size.w / (this.w + RIM * 2), size.h / (this.h + RIM * 2))
    this.ox = (size.w - this.w * this.s) / 2
    this.oy = (size.h - this.h * this.s) / 2
    if (this.pending && now > this.pending.until) this.pending = null
    this.flood(now, view, play)
    this.shake = Math.max(0, this.shake - dt * 0.025)
    const jolt = calmMotion() ? 0 : this.shake
    ctx.save()
    ctx.translate((Math.random() - 0.5) * jolt, (Math.random() - 0.5) * jolt)
    this.ground(c)
    ctx.drawImage(this.base, 0, 0, size.w, size.h)
    this.sea(ctx, f)
    this.drawItems(ctx, f)
    for (const b of this.balloons.values()) this.drawBalloon(ctx, b, f)
    if (this.pending) {
      this.drawBalloon(ctx, { ...this.pending, x: this.pending.x + 0.5, y: this.pending.y + 0.5, id: 0, owner: view.you ?? 0, range: 1, burst: this.clock.now(now) + FUSE, slide: 0, at: 0, born: now }, f)
    }
    this.water(ctx, f)
    const seats = this.bodies.map((_, i) => i).filter((i) => this.bodies[i].alive)
    seats.sort((a, b) => this.bodies[a].y - this.bodies[b].y || a - b)
    for (const seat of seats) this.swimmer(ctx, seat, f)
    this.effects(ctx, f)
    ctx.restore()
    this.hud(ctx, f)
  }

  /** 漲潮：照時間淹，不用等伺服器說 */
  private flood(now: number, view: BallsView, play: (s: Sound) => void) {
    if (!this.tide || view.stage !== 'play') return
    const [at, gap, count] = this.tide
    const clock = this.clock.now(now)
    if (!this.warned && clock > at - 1800) {
      this.warned = true
      this.pops.push({ x: this.w / 2, y: this.h / 2, text: '漲潮了！往中間跑！', color: 'danger', life: 0, big: true })
      play('tide')
    }
    const wet = clamp(Math.max(count, Math.floor((clock - at) / gap) + 1), 0, this.order.length)
    if (wet <= this.wet) return
    for (let i = this.wet; i < wet; i++) {
      const [x, y] = this.order[i]
      this.tiles[this.cell(x, y)] = ROCK
      this.items.delete(this.cell(x, y))
      this.spray(x + 0.5, y + 0.5, 5, 2)
    }
    this.wet = wet
    this.paints += 1
  }

  private ground(c: Palette) {
    const { w, h } = this.size
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const key = [this.key, this.paints, w, h, dpr, c]
    if (key.every((k, i) => k === this.baseKey[i])) return
    this.baseKey = key
    const pw = Math.max(1, Math.round(w * dpr))
    const ph = Math.max(1, Math.round(h * dpr))
    if (this.base.width !== pw || this.base.height !== ph) {
      this.base.width = pw
      this.base.height = ph
    }
    const ctx = this.base.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const s = this.s
    ctx.fillStyle = c['wb-water']
    ctx.fillRect(0, 0, w, h)
    const wet = new Set(this.order.slice(0, this.wet).map(([x, y]) => this.cell(x, y)))
    const dry = this.order.slice(this.wet)
    // 沙灘的邊：沿著還沒淹掉的格子，所以漲潮時島會一圈一圈縮小
    for (const [grow, color] of [
      [0.36, fade(c['wb-foam'], 0.5)],
      [0.22, c['wb-foam']],
      [0.1, darker(c['wb-sand-b'], 0.14)],
    ] as const) {
      ctx.fillStyle = color
      ctx.beginPath()
      const side = (1 + grow * 2) * s
      for (const [x, y] of dry) ctx.roundRect(this.px(x - grow), this.py(y - grow), side, side, (0.3 + grow) * s)
      ctx.fill()
    }
    for (const [x, y] of dry) {
      ctx.fillStyle = (x + y) % 2 ? c['wb-sand-b'] : c['wb-sand-a']
      ctx.fillRect(this.px(x), this.py(y), s + 0.5, s + 0.5)
    }
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const at = this.cell(x, y)
        if (wet.has(at)) continue
        if (this.tiles[at] === ROCK) this.rock(ctx, x, y, c)
        else if (this.tiles[at] === CRATE) this.crate(ctx, x, y, c)
      }
    }
  }

  private rock(ctx: CanvasRenderingContext2D, x: number, y: number, c: Palette) {
    const s = this.s
    const [px, py] = [this.px(x), this.py(y)]
    ctx.fillStyle = 'rgb(0 0 0 / 0.16)'
    ctx.beginPath()
    ctx.roundRect(px + s * 0.06, py + s * 0.16, s * 0.9, s * 0.84, s * 0.26)
    ctx.fill()
    ctx.fillStyle = darker(c['wb-rock'], 0.3)
    ctx.beginPath()
    ctx.roundRect(px + s * 0.05, py + s * 0.08, s * 0.9, s * 0.86, s * 0.26)
    ctx.fill()
    ctx.fillStyle = c['wb-rock']
    ctx.beginPath()
    ctx.roundRect(px + s * 0.05, py + s * 0.02, s * 0.9, s * 0.76, s * 0.26)
    ctx.fill()
    ctx.fillStyle = lighter(c['wb-rock'], 0.28)
    ctx.beginPath()
    ctx.ellipse(px + s * 0.36, py + s * 0.24, s * 0.18, s * 0.09, -0.35, 0, TAU)
    ctx.fill()
    ctx.fillStyle = darker(c['wb-rock'], 0.16)
    const k = (x * 7 + y * 13) % 5
    ctx.beginPath()
    ctx.arc(px + s * (0.6 + k * 0.03), py + s * 0.52, s * 0.05, 0, TAU)
    ctx.arc(px + s * (0.44 - k * 0.03), py + s * 0.6, s * 0.035, 0, TAU)
    ctx.fill()
  }

  private crate(ctx: CanvasRenderingContext2D, x: number, y: number, c: Palette) {
    const s = this.s
    const [px, py] = [this.px(x), this.py(y)]
    const r = s * 0.1
    ctx.fillStyle = 'rgb(0 0 0 / 0.16)'
    ctx.beginPath()
    ctx.roundRect(px + s * 0.08, py + s * 0.16, s * 0.88, s * 0.84, r)
    ctx.fill()
    ctx.fillStyle = darker(c['wb-crate-edge'], 0.12)
    ctx.beginPath()
    ctx.roundRect(px + s * 0.06, py + s * 0.08, s * 0.88, s * 0.87, r)
    ctx.fill()
    ctx.fillStyle = c['wb-crate-edge']
    ctx.beginPath()
    ctx.roundRect(px + s * 0.06, py + s * 0.02, s * 0.88, s * 0.8, r)
    ctx.fill()
    ctx.fillStyle = c['wb-crate']
    ctx.fillRect(px + s * 0.16, py + s * 0.12, s * 0.68, s * 0.6)
    ctx.strokeStyle = darker(c['wb-crate'], 0.2)
    ctx.lineWidth = Math.max(1, s * 0.035)
    ctx.beginPath()
    for (const k of [0.32, 0.52]) {
      ctx.moveTo(px + s * 0.16, py + s * k)
      ctx.lineTo(px + s * 0.84, py + s * k)
    }
    ctx.stroke()
    // 斜的木條
    ctx.save()
    ctx.beginPath()
    ctx.rect(px + s * 0.16, py + s * 0.12, s * 0.68, s * 0.6)
    ctx.clip()
    ctx.strokeStyle = c['wb-crate-edge']
    ctx.lineWidth = s * 0.13
    ctx.beginPath()
    if ((x + y) % 2) {
      ctx.moveTo(px + s * 0.1, py + s * 0.76)
      ctx.lineTo(px + s * 0.9, py + s * 0.08)
    } else {
      ctx.moveTo(px + s * 0.1, py + s * 0.08)
      ctx.lineTo(px + s * 0.9, py + s * 0.76)
    }
    ctx.stroke()
    ctx.restore()
    ctx.strokeStyle = lighter(c['wb-crate'], 0.25, 0.8)
    ctx.lineWidth = Math.max(1, s * 0.04)
    ctx.beginPath()
    ctx.moveTo(px + s * 0.12, py + s * 0.055)
    ctx.lineTo(px + s * 0.88, py + s * 0.055)
    ctx.stroke()
  }

  /** 海浪、淹掉的格子、快淹到的格子 */
  private sea(ctx: CanvasRenderingContext2D, { colors: c, now, view }: Frame) {
    const s = this.s
    const calm = calmMotion()
    ctx.strokeStyle = fade(c['wb-foam'], 0.55)
    ctx.lineWidth = Math.max(1, s * 0.05)
    ctx.lineCap = 'round'
    for (let i = 0; i < this.wet; i++) {
      const [x, y] = this.order[i]
      if ((x * 5 + y * 3) % 3 !== 0) continue
      const drift = calm ? 0 : Math.sin(now / 700 + x + y * 2) * 0.1
      const [px, py] = [this.px(x + 0.5 + drift), this.py(y + 0.5)]
      ctx.beginPath()
      ctx.moveTo(px - s * 0.26, py)
      ctx.quadraticCurveTo(px, py - s * 0.16, px + s * 0.26, py)
      ctx.stroke()
    }
    if (!this.tide || view.stage !== 'play') return
    const [at, gap] = this.tide
    const clock = this.clock.now(now)
    for (let i = this.wet; i < this.order.length; i++) {
      const left = at + i * gap - clock
      if (left > 1500) break
      const [x, y] = this.order[i]
      const blink = calm ? 0.5 : 0.35 + 0.3 * Math.sin(now / 70)
      ctx.fillStyle = fade(c['wb-water'], blink * (1.3 - left / 1500))
      ctx.fillRect(this.px(x), this.py(y), s, s)
    }
  }

  private drawItems(ctx: CanvasRenderingContext2D, { colors: c, now, font }: Frame) {
    const s = this.s
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const [at, { kind, born }] of this.items) {
      const [x, y] = [at % this.w, Math.floor(at / this.w)]
      const age = now - born
      const grow = age < 200 ? 0.2 + 0.9 * (age / 200) : 1.1 - 0.1 * clamp((age - 200) / 120, 0, 1)
      const bob = calmMotion() ? 0 : Math.sin(now / 300 + x * 2 + y) * 0.03
      const [px, py] = [this.px(x + 0.5), this.py(y + 0.48 + bob)]
      const r = s * 0.38 * grow
      ctx.fillStyle = 'rgb(0 0 0 / 0.18)'
      ctx.beginPath()
      ctx.ellipse(px, this.py(y + 0.86), r * 0.8, r * 0.26, 0, 0, TAU)
      ctx.fill()
      ctx.fillStyle = c.surface
      ctx.strokeStyle = kind === 5 ? c['td-gold'] : c.ok
      ctx.lineWidth = Math.max(1.5, s * 0.07)
      ctx.beginPath()
      ctx.roundRect(px - r, py - r, r * 2, r * 2, r * 0.6)
      ctx.fill()
      ctx.stroke()
      ctx.font = `${s * 0.46 * grow}px ${font}`
      ctx.fillStyle = c['text-h']
      ctx.fillText(ITEMS[kind].icon, px, py + s * 0.03)
    }
  }

  private drawBalloon(ctx: CanvasRenderingContext2D, b: Balloon, { colors: c, now }: Frame) {
    const s = this.s
    const [x, y] = this.balloonAt(b, now)
    const left = b.burst - this.clock.now(now)
    const born = clamp((now - b.born) / 130, 0, 1)
    const hurry = clamp(1 - left / 700, 0, 1)
    const beat = calmMotion() ? 0 : Math.sin(now / (150 - hurry * 100)) * (0.05 + hurry * 0.06)
    const r = s * 0.37 * (0.55 + 0.45 * born) * (1 + hurry * 0.12)
    const [px, py] = [this.px(x), this.py(y + 0.03)]
    const color = mix(c['wb-water'], this.color(b.owner), 0.45)
    ctx.fillStyle = 'rgb(0 0 0 / 0.22)'
    ctx.beginPath()
    ctx.ellipse(px, this.py(y + 0.38), r * 0.9, r * 0.3, 0, 0, TAU)
    ctx.fill()
    // 上面的結
    ctx.fillStyle = darker(color, 0.2)
    ctx.beginPath()
    ctx.moveTo(px, py - r * (0.85 + beat))
    ctx.lineTo(px - r * 0.24, py - r * (1.24 + beat))
    ctx.lineTo(px + r * 0.24, py - r * (1.24 + beat))
    ctx.fill()
    const [rx, ry] = [r * (1 - beat), r * (1 + beat) * 0.96]
    ctx.fillStyle = darker(color, 0.16)
    ctx.beginPath()
    ctx.ellipse(px, py, rx, ry, 0, 0, TAU)
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.ellipse(px - r * 0.06, py - r * 0.08, rx * 0.88, ry * 0.88, 0, 0, TAU)
    ctx.fill()
    ctx.fillStyle = 'rgb(255 255 255 / 0.75)'
    ctx.beginPath()
    ctx.ellipse(px - r * 0.36, py - r * 0.42, r * 0.22, r * 0.14, -0.6, 0, TAU)
    ctx.fill()
    if (hurry > 0) {
      ctx.fillStyle = `rgb(255 255 255 / ${hurry * (0.3 + 0.3 * Math.sin(now / 40))})`
      ctx.beginPath()
      ctx.ellipse(px, py, rx, ry, 0, 0, TAU)
      ctx.fill()
    }
  }

  private water(ctx: CanvasRenderingContext2D, { colors: c, now }: Frame) {
    this.splashes = this.splashes.filter((p) => now - p.at < WATER)
    const s = this.s
    for (const [grow, color] of [
      [0.12, c['wb-foam']],
      [0, c['wb-water']],
      [-0.2, lighter(c['wb-water'], 0.45)],
    ] as const) {
      ctx.fillStyle = color
      for (const p of this.splashes) {
        const age = now - p.at
        const out = clamp(age / 90, 0, 1)
        const thin = clamp((WATER - age) / 150, 0, 1)
        const half = Math.max(0, (0.34 + grow) * thin + (calmMotion() ? 0 : Math.sin(age / 28) * 0.02))
        if (half <= 0) continue
        const [cx, cy] = [p.x + 0.5, p.y + 0.5]
        const [up, right, down, left] = p.arms.map((n) => (n * out + 0.4 + grow) * (0.5 + thin * 0.5))
        const box = (x: number, y: number, w: number, h: number) => {
          ctx.beginPath()
          ctx.roundRect(this.px(x), this.py(y), w * s, h * s, half * s)
          ctx.fill()
        }
        box(cx - left, cy - half, left + right, half * 2)
        box(cx - half, cy - up, half * 2, up + down)
      }
    }
  }

  /** 戴泳帽和蛙鏡的小人 */
  private swimmer(ctx: CanvasRenderingContext2D, seat: number, f: Frame) {
    const { view, colors: c, now, dt, names, font } = f
    const b = this.bodies[seat]
    const mine = seat === view.you
    const k = Math.exp(-dt / BLEND)
    b.ex *= k
    b.ey *= k
    const [wx, wy] = this.project(seat, b, now)
    const moved = Math.hypot(wx + b.ex - (this.last[seat]?.[0] ?? wx), wy + b.ey - (this.last[seat]?.[1] ?? wy))
    this.last[seat] = [wx + b.ex, wy + b.ey]
    b.gait = moved > 0.002 ? b.gait + moved * 9 : 0
    const s = this.s
    const r = s * 0.46
    const color = this.color(seat)
    const face = b.trap ? 3 : this.facing(seat, b)
    const calm = calmMotion()
    const float = b.trap && !calm ? Math.sin(now / 260 + seat) * 0.06 - 0.12 : 0
    const px = this.px(wx + b.ex)
    const ground = this.py(wy + b.ey + 0.32)
    const py = this.py(wy + b.ey - 0.08 + float) - Math.abs(Math.sin(b.gait)) * r * 0.12
    if ((b.flags & F_SAFE) !== 0 && !b.trap && Math.floor(now / 90) % 2 === 0) ctx.globalAlpha = 0.45
    ctx.fillStyle = 'rgb(0 0 0 / 0.24)'
    ctx.beginPath()
    ctx.ellipse(px, ground, r * 0.72, r * 0.24, 0, 0, TAU)
    ctx.fill()
    const skin = c['wb-skin']
    const step = Math.sin(b.gait) * r * 0.18
    ctx.fillStyle = darker(skin, 0.14)
    for (const side of [-1, 1]) {
      const lift = Math.max(0, side * step)
      ctx.beginPath()
      ctx.ellipse(px + side * r * 0.28, ground - lift, r * 0.22, r * 0.15, 0, 0, TAU)
      ctx.fill()
    }
    // 身體和手
    ctx.fillStyle = darker(color, 0.14)
    ctx.beginPath()
    ctx.roundRect(px - r * 0.46, py + r * 0.18, r * 0.92, r * 0.7, r * 0.3)
    ctx.fill()
    ctx.fillStyle = skin
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.arc(px + side * r * 0.54, py + r * 0.5 - side * step * 0.6, r * 0.16, 0, TAU)
      ctx.fill()
    }
    // 頭
    const hy = py - r * 0.26
    const hr = r * 0.74
    ctx.fillStyle = darker(skin, 0.12)
    ctx.beginPath()
    ctx.arc(px, hy + r * 0.05, hr, 0, TAU)
    ctx.fill()
    ctx.fillStyle = skin
    ctx.beginPath()
    ctx.arc(px, hy, hr, 0, TAU)
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    if (face === 1) ctx.arc(px, hy, hr * 1.02, 0, TAU)
    else ctx.arc(px, hy, hr * 1.02, Math.PI * 0.98, Math.PI * 2.02)
    ctx.fill()
    ctx.strokeStyle = lighter(color, 0.5)
    ctx.lineWidth = Math.max(1, r * 0.1)
    ctx.beginPath()
    ctx.arc(px, hy + hr * 0.55, hr * 1.32, -Math.PI * 0.68, -Math.PI * 0.32)
    ctx.stroke()
    // 蛙鏡
    const look = face === 4 ? -1 : face === 2 ? 1 : 0
    ctx.strokeStyle = fade(c['text-h'], 0.8)
    ctx.lineWidth = Math.max(1.5, r * 0.16)
    ctx.beginPath()
    ctx.moveTo(px - hr * 0.97, hy + r * 0.04)
    ctx.quadraticCurveTo(px, hy + r * 0.14, px + hr * 0.97, hy + r * 0.04)
    ctx.stroke()
    if (face !== 1) {
      const eyes = look === 0 ? [-0.32, 0.32] : [look * 0.12, look * 0.64]
      for (const e of eyes) {
        const [ex, ey] = [px + e * r, hy + r * 0.1]
        ctx.fillStyle = c['toon-white']
        ctx.strokeStyle = darker(c['wb-water'], 0.45)
        ctx.lineWidth = Math.max(1, r * 0.09)
        ctx.beginPath()
        ctx.ellipse(ex, ey, r * 0.23, r * 0.21, 0, 0, TAU)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = c['toon-ink']
        ctx.beginPath()
        if (b.trap) {
          ctx.ellipse(ex, ey, r * 0.13, r * 0.045, 0.3 * Math.sign(e || 1), 0, TAU)
        } else ctx.arc(ex + look * r * 0.08, ey + r * 0.03, r * 0.105, 0, TAU)
        ctx.fill()
      }
      ctx.strokeStyle = darker(skin, 0.5)
      ctx.lineWidth = Math.max(1, r * 0.07)
      ctx.beginPath()
      if (b.trap) ctx.arc(px + look * r * 0.3, hy + r * 0.5, r * 0.09, 0, TAU)
      else ctx.arc(px + look * r * 0.36, hy + r * 0.38, r * 0.13, 0.2, Math.PI - 0.2)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    if (b.trap) this.bubble(ctx, px, py + r * 0.05, r * 1.55, b.trap, f, mine)
    if (mine) {
      const hop = calm ? 0 : Math.abs(Math.sin(now / 260)) * r * 0.2
      const ty = py - r * 1.28 - hop - (b.trap ? r * 0.55 : 0)
      ctx.fillStyle = c['text-h']
      ctx.strokeStyle = c.surface
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(px, ty + r * 0.26)
      ctx.lineTo(px - r * 0.26, ty - r * 0.1)
      ctx.lineTo(px + r * 0.26, ty - r * 0.1)
      ctx.closePath()
      ctx.stroke()
      ctx.fill()
    }
    const since = this.goAt === null ? 0 : now - this.goAt
    const label = view.stage === 'ready' ? 1 : view.stage === 'play' ? clamp(2 - since / 1200, 0, 1) : 0
    if (label <= 0) return
    const name = mine ? '你' : names[seat]
    ctx.globalAlpha = label
    ctx.font = `700 ${clamp(s * 0.34, 10, 14)}px ${font}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const w = ctx.measureText(name).width + 10
    const [lx, ly] = [clamp(px, w / 2 + 2, this.size.w - w / 2 - 2), Math.min(ground + s * 0.36, this.size.h - 9)]
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(lx - w / 2, ly - 8, w, 16, 8)
    ctx.fill()
    ctx.fillStyle = inkOn(color)
    ctx.fillText(name, lx, ly + 0.5)
    ctx.globalAlpha = 1
  }
  private last: Point[] = []

  private bubble(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, trap: Trap, { colors: c, now }: Frame, mine: boolean) {
    const wob = calmMotion() ? 0 : Math.sin(now / 170) * 0.03
    ctx.fillStyle = fade(c['wb-water'], 0.3)
    ctx.strokeStyle = fade(c['wb-foam'], 0.95)
    ctx.lineWidth = Math.max(1.5, r * 0.07)
    ctx.beginPath()
    ctx.ellipse(x, y, r * (1 + wob), r * (1 - wob), 0, 0, TAU)
    ctx.fill()
    ctx.stroke()
    ctx.strokeStyle = 'rgb(255 255 255 / 0.9)'
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.arc(x, y, r * 0.78, Math.PI * 1.08, Math.PI * 1.36)
    ctx.stroke()
    // 外圈：還能撐多久；內圈：掙扎到哪了
    const left = clamp((trap.until - this.clock.now(now)) / 5000, 0, 1)
    ctx.lineWidth = Math.max(2, r * 0.12)
    ctx.strokeStyle = left < 0.35 ? c.danger : fade(c.surface, 0.85)
    ctx.beginPath()
    ctx.arc(x, y, r * 1.16, -Math.PI / 2, -Math.PI / 2 + TAU * left)
    ctx.stroke()
    if (trap.taps > 0) {
      ctx.strokeStyle = mine ? c.ok : c['td-gold']
      ctx.beginPath()
      ctx.arc(x, y, r * 1.02, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, trap.taps / trap.need))
      ctx.stroke()
    }
  }

  private spray(x: number, y: number, count: number, push: number, color?: string) {
    const c = this.palette
    if (!c) return
    for (let i = 0; i < count; i++) {
      if (calmMotion() && i % 4) continue
      const a = Math.random() * TAU
      const v = push * (0.2 + Math.random() * 0.8)
      this.drops.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v * 0.7,
        z: 0,
        vz: 2 + Math.random() * 3,
        life: 0,
        span: 420 + Math.random() * 380,
        size: 0.05 + Math.random() * 0.07,
        color: color && i % 2 ? color : i % 3 ? lighter(c['wb-water'], 0.35) : c['wb-foam'],
      })
    }
  }

  private chips(x: number, y: number) {
    const c = this.palette
    if (!c) return
    for (let i = 0; i < (calmMotion() ? 3 : 9); i++) {
      const a = Math.random() * TAU
      const v = 1.2 + Math.random() * 2.6
      this.drops.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.7, z: 0.2, vz: 2.5 + Math.random() * 2.5, life: 0, span: 520 + Math.random() * 300, size: 0.08 + Math.random() * 0.09, color: i % 2 ? c['wb-crate'] : c['wb-crate-edge'] })
    }
  }

  private effects(ctx: CanvasRenderingContext2D, { dt, colors: c, font }: Frame) {
    const step = dt / 1000
    const s = this.s
    for (const d of this.drops) {
      d.life += dt
      d.x += d.vx * step
      d.y += d.vy * step
      d.z = Math.max(0, d.z + d.vz * step)
      d.vz -= 13 * step
      ctx.fillStyle = fade(d.color, clamp(1.6 - (1.6 * d.life) / d.span, 0, 1))
      const [px, py] = [this.px(d.x), this.py(d.y - d.z)]
      ctx.beginPath()
      ctx.arc(px, py, d.size * s, 0, TAU)
      ctx.fill()
    }
    this.drops = this.drops.filter((d) => d.life < d.span)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const p of this.pops) {
      p.life += dt
      const k = p.life / (p.big ? 1900 : 1100)
      const size = (p.big ? clamp(s * 0.95, 20, 40) : clamp(s * 0.46, 13, 20)) * (k < 0.1 ? 0.5 + k * 6 : 1.1)
      ctx.globalAlpha = clamp(2.5 - k * 2.5, 0, 1)
      ctx.font = `800 ${size}px ${font}`
      ctx.lineWidth = Math.max(4, size * 0.24)
      ctx.strokeStyle = c.surface
      const half = ctx.measureText(p.text).width / 2 + 4
      const px = clamp(this.px(p.x), Math.min(half, this.size.w / 2), Math.max(this.size.w - half, this.size.w / 2))
      const py = Math.max(size * 0.7, this.py(p.y - k * 0.6))
      ctx.strokeText(p.text, px, py)
      ctx.fillStyle = c[p.color as keyof Palette] ?? c['text-h']
      ctx.fillText(p.text, px, py)
      ctx.globalAlpha = 1
    }
    this.pops = this.pops.filter((p) => p.life < (p.big ? 1900 : 1100))
  }

  /** 倒數、困住時的提示、回合結果 */
  private hud(ctx: CanvasRenderingContext2D, { view, colors: c, now, font, names, touch, play }: Frame) {
    const { w, h } = this.size
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    const big = (text: string, size: number, color: string, alpha: number, y: number) => {
      ctx.globalAlpha = alpha
      ctx.font = `900 ${size}px ${font}`
      ctx.lineWidth = Math.max(5, size * 0.18)
      ctx.strokeStyle = c.surface
      ctx.strokeText(text, w / 2, y)
      ctx.fillStyle = color
      ctx.fillText(text, w / 2, y)
      ctx.globalAlpha = 1
    }
    const side = Math.min(w, h)
    if (view.stage === 'ready' && view.nextIn !== null) {
      this.goAt = null
      const left = view.nextIn - Math.max(0, this.clock.now(now) - view.clock)
      const n = clamp(Math.ceil(left / 1000), 0, 3)
      if (n > 0 && n !== this.count) {
        this.count = n
        play('count')
      }
      const part = left > 0 ? 1 - (left % 1000) / 1000 : 1
      if (n > 0) big(`${n}`, side * 0.3 * (1.25 - part * 0.3), c.accent, 1 - part * 0.5, h / 2)
    }
    if (view.stage === 'play') {
      if (this.goAt === null) {
        this.goAt = now
        if (view.stageMs < 1500) play('go')
      }
      const age = now - this.goAt
      if (age < 650 && view.stageMs < 1500) big('開戰！', side * 0.17 * (1 + age / 1600), c.accent, 1 - age / 650, h / 2)
    }
    if (view.stage === 'over' || view.stage === 'end') {
      const key = `${view.game}-${view.round}`
      if (key !== this.endKey) {
        this.endKey = key
        this.endAt = now
      }
      const age = clamp((now - this.endAt) / 260, 0, 1)
      const won = view.champions
      const mine = view.you !== null && won.includes(view.you)
      const who = view.options.teams ? (won.length > 0 ? (view.seats[won[0]].team === 0 ? '紅隊' : '藍隊') : '') : names[won[0]]
      const what = view.stage === 'end' ? '贏了這局！' : '贏了這回合'
      const text = won.length === 0 ? '同歸於盡！' : `${mine && !view.options.teams ? '你' : who}${what}`
      const color = won.length === 0 ? c['text-h'] : this.color(won[0])
      big(text, Math.min(side * 0.13, (w * 0.86) / text.length) * (0.7 + 0.3 * age), color, age, h / 2)
    }
    const me = view.you === null ? undefined : this.bodies[view.you]
    if (view.stage === 'play' && me?.alive && me.trap) {
      const text = touch ? '狂點「掙脫」！' : '狂按空白鍵掙脫！'
      const pulse = calmMotion() ? 1 : 1 + 0.06 * Math.sin(now / 60)
      const y = me.y > this.h * 0.55 ? h * 0.16 : h * 0.84
      big(text, Math.min(30, w * 0.075) * pulse, c.danger, 1, y)
      const bw = Math.min(240, w * 0.6)
      ctx.fillStyle = c.surface
      ctx.beginPath()
      ctx.roundRect(w / 2 - bw / 2 - 2, y + 20, bw + 4, 14, 7)
      ctx.fill()
      ctx.fillStyle = c.ok
      ctx.beginPath()
      ctx.roundRect(w / 2 - bw / 2, y + 22, Math.max(10, bw * Math.min(1, me.trap.taps / me.trap.need)), 10, 5)
      ctx.fill()
    }
  }
}
