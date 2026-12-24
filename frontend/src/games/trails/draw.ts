/**
 * 光跡大亂鬥的畫面。移動和碰撞都在伺服器算，每 32 毫秒送一次每顆頭的位置和角度；這裡：
 * - 線是那些點連起來的，畫在一張不清掉的底圖上（`layer`），每一格只補新的一小段。
 * - 每顆頭往前推算到「現在按的鍵送到伺服器的那一刻」（`Clock` 對時加上半個來回）。自己的頭照按鍵紀錄轉彎，
 *   所以一按就轉；別人的照他最後在轉的方向。跟伺服器對不上的那一點點差距在 0.1 秒內慢慢補（`ex`、`ey`）。
 */

import {
  calmMotion,
  clamp,
  fade,
  inkOn,
  lighter,
  SEAT_COLORS,
  type StageSize,
} from '../shared/stage'
import type { ClockSync } from '../shared/clock'
import {
  F_DRAW,
  GHOST,
  has,
  ITEMS,
  MIRROR,
  radiusOf,
  RUSH,
  speedOf,
  TURN,
  turnOf,
  WARP,
  WIPE,
  type TrailsEvent,
  type TrailsView,
} from './types'

export const COLORS = [
  ...SEAT_COLORS,
  'toon-white',
  'tr-bg',
  'tr-grid',
  'accent',
  'ok',
  'danger',
  'text',
  'text-h',
  'surface',
  'border',
] as const
export type Palette = Record<(typeof COLORS)[number], string>

export type Sound = 'count' | 'go' | 'boom' | 'out' | 'item' | 'hex' | 'point' | 'shrink' | 'wipe' | 'win' | 'lose'

export type Frame = {
  view: TrailsView
  now: number
  dt: number
  /** 現在按著哪邊（-1、0、1） */
  dir: number
  names: string[]
  colors: Palette
  font: string
  play: (sound: Sound) => void
}

type Head = { x: number; y: number; a: number; flags: number; at: number; ex: number; ey: number; alive: boolean }
type Seg = [seat: number, x0: number, y0: number, x1: number, y1: number, r: number]
type Spark = { x: number; y: number; vx: number; vy: number; life: number; span: number; size: number; color: string }
type Pop = { x: number; y: number; text: string; color: string; life: number }
type Ring = { x: number; y: number; color: string; life: number }

const TAU = Math.PI * 2
/** 底圖一格幾個像素 */
const LAYER = 2
const ITEM_R = 14
/** 直的畫面至少留這麼高給左右兩顆按鈕 */
const PADS = 72
/** 對不上的時候多快補回來（毫秒） */
const BLEND = 70

export class Scene {
  private key = ''
  private seen: TrailsView | null = null
  private colors: Palette | null = null
  private size = 0
  private inset = 0
  private warned = false
  private layer = document.createElement('canvas')
  private old = document.createElement('canvas')
  private wiped = -1e9
  private segs: Seg[] = []
  private heads: Head[] = []
  private at = 0
  private items = new Map<number, { kind: number; x: number; y: number; born: number }>()
  private fx: number[][] = []
  /** 自己按鍵的紀錄：送到伺服器的時間、方向 */
  private keys: { at: number; dir: number }[] = []
  private sparks: Spark[] = []
  private pops: Pop[] = []
  private rings: Ring[] = []
  private shake = 0
  private count = 0
  private s = 1
  private ox = 0
  private oy = 0
  private readonly clock: ClockSync

  constructor(clock: ClockSync) {
    this.clock = clock
  }

  /** 自己現在按的鍵什麼時候會送到伺服器 */
  private ahead(now: number): number {
    return this.clock.now(now) + this.clock.rtt / 2
  }

  steer(dir: number, now: number) {
    this.keys.push({ at: this.ahead(now), dir })
    if (this.keys.length > 60) this.keys.splice(0, 30)
  }

  // ---- 伺服器送來的 ----

  private load(view: TrailsView) {
    if (view === this.seen) return
    this.seen = view
    const key = `${view.game}-${view.round}`
    const fresh = key !== this.key
    this.fx = view.seats.map((s) => [...s.fx])
    this.inset = view.inset
    this.items = new Map(
      view.items.map(([id, kind, x, y]) => [id, { kind, x, y, born: this.items.get(id)?.born ?? -1e9 }]),
    )
    // 新的回合、中途進來、斷線回來：照伺服器給的整張圖重畫
    if (!fresh && Math.abs(view.at - this.at) < 250) return
    if (fresh) {
      this.count = 0
      this.warned = false
      this.sparks = []
      this.pops = []
      this.rings = []
      this.wiped = -1e9
    }
    this.key = key
    this.size = view.size
    this.at = view.at
    this.heads = view.heads.map((h) => ({
      x: h?.[0] ?? 0,
      y: h?.[1] ?? 0,
      a: h?.[2] ?? 0,
      flags: h?.[3] ?? 0,
      at: view.at,
      ex: 0,
      ey: 0,
      alive: h !== null,
    }))
    this.segs = view.trails.flatMap((strokes, seat) =>
      strokes.flatMap(([r, ...p]) => {
        const out: Seg[] = []
        for (let i = 2; i < p.length; i += 2) out.push([seat, p[i - 2], p[i - 1], p[i], p[i + 1], r])
        return out
      }),
    )
    this.repaint()
  }

  private repaint() {
    const px = Math.max(1, Math.round(this.size * LAYER))
    for (const c of [this.layer, this.old]) {
      if (c.width !== px || c.height !== px) {
        c.width = px
        c.height = px
      }
    }
    const ctx = this.layer.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, px, px)
    const from = this.segs
    this.segs = []
    for (const seg of from) this.ink(seg)
  }

  /** 補一小段線：外面是座位的顏色，中間亮一點 */
  private ink(seg: Seg) {
    this.segs.push(seg)
    const c = this.colors
    if (!c) return
    const ctx = this.layer.getContext('2d')!
    const [seat, x0, y0, x1, y1, r] = seg
    const color = c[SEAT_COLORS[seat % 8]]
    ctx.setTransform(LAYER, 0, 0, LAYER, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = color
    ctx.lineWidth = r * 2
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.stroke()
    // 圓頭會蓋掉前一段中間的亮線，往回補幾段
    ctx.strokeStyle = lighter(color, 0.45)
    ctx.lineWidth = Math.max(0.8, r * 0.7)
    ctx.beginPath()
    let [px, py] = [x1, y1]
    ctx.moveTo(px, py)
    for (let i = this.segs.length - 1, n = 0; i >= 0 && n < 4; i--) {
      const q = this.segs[i]
      if (this.segs.length - i > 60) break
      if (q[0] !== seat) continue
      if (Math.abs(q[3] - px) + Math.abs(q[4] - py) > 0.3) break
      ctx.lineTo(q[1], q[2])
      ;[px, py] = [q[1], q[2]]
      n += 1
    }
    ctx.stroke()
  }

  event(e: TrailsEvent, now: number, you: number | null, play: (s: Sound) => void) {
    if (e.type === 'tick') this.tick(e, now, you, play)
    else if (e.type === 'dead') this.die(e, you, play)
    else if (e.type === 'item') this.items.set(e.id, { kind: e.kind, x: e.x, y: e.y, born: now })
    else if (e.type === 'gone') this.items.delete(e.id)
    else if (e.type === 'got') this.got(e, now, you, play)
  }

  private tick(e: Extract<TrailsEvent, { type: 'tick' }>, now: number, you: number | null, play: (s: Sound) => void) {
    if (!this.seen || e.at <= this.at) return
    this.at = e.at
    if (e.b !== undefined) {
      this.inset = e.b
      if (!this.warned) {
        this.warned = true
        play('shrink')
        this.pops.push({ x: this.size / 2, y: this.size * 0.42, text: '場地開始縮小！', color: 'danger', life: 0 })
      }
    }
    e.h.forEach((wire, seat) => {
      const h = this.heads[seat]
      if (!h || !wire) return
      const before = this.project(seat, h, now, you).at(-1)!
      const [x, y, a, flags] = wire
      const step = Math.hypot(x - h.x, y - h.y)
      if ((flags & F_DRAW) !== 0 && step > 0 && step < 60) this.ink([seat, h.x, h.y, x, y, radiusOf(flags)])
      Object.assign(h, { x, y, a, flags, at: e.at, alive: true })
      const after = this.project(seat, h, now, you).at(-1)!
      h.ex += before[0] - after[0]
      h.ey += before[1] - after[1]
      // 差太多（穿牆、剛接上）就直接跳過去
      if (Math.hypot(h.ex, h.ey) > 26) h.ex = h.ey = 0
    })
  }

  private die(e: Extract<TrailsEvent, { type: 'dead' }>, you: number | null, play: (s: Sound) => void) {
    const h = this.heads[e.seat]
    const c = this.colors
    if (!h || !c) return
    h.alive = false
    if ((h.flags & F_DRAW) !== 0 && Math.hypot(e.x - h.x, e.y - h.y) < 40) {
      this.ink([e.seat, h.x, h.y, e.x, e.y, radiusOf(h.flags)])
    }
    const color = c[SEAT_COLORS[e.seat % 8]]
    this.rings.push({ x: e.x, y: e.y, color, life: 0 })
    for (let i = 0; i < 34; i++) this.spark(e.x, e.y, 150, i % 3 ? color : lighter(color, 0.6))
    if (e.seat === you) {
      this.shake = 9
      play('out')
    } else {
      play('boom')
      const me = you === null ? undefined : this.heads[you]
      const points = (me?.alive ? 1 : 0) + (e.by === you && you !== null ? 1 : 0)
      if (points > 0) {
        const at = e.by === you ? e : me!
        this.pops.push({ x: at.x, y: at.y - 14, text: `+${points}`, color: 'ok', life: 0 })
        play('point')
      }
    }
  }

  private got(e: Extract<TrailsEvent, { type: 'got' }>, now: number, you: number | null, play: (s: Sound) => void) {
    const item = this.items.get(e.id)
    this.items.delete(e.id)
    const info = ITEMS[e.kind]
    if (e.until !== null) {
      const until = e.until
      this.fx.forEach((fx, seat) => {
        if ((info.who === 'me') === (seat === e.seat)) fx[e.kind] = until
      })
    }
    if (item) {
      this.rings.push({ x: item.x, y: item.y, color: '', life: 0 })
      this.pops.push({ x: item.x, y: item.y - 16, text: info.name, color: whoColor(info.who), life: 0 })
    }
    if (e.kind === WIPE) {
      // 舊的線慢慢淡掉
      ;[this.layer, this.old] = [this.old, this.layer]
      this.wiped = now
      this.segs = []
      this.repaint()
      play('wipe')
    } else if (e.seat === you) play('item')
    else if (info.who === 'others' && you !== null && this.heads[you]?.alive) play('hex')
  }

  // ---- 推算 ----

  /** 從伺服器最後給的位置推算到現在，回傳一路上的點（最後一點是頭） */
  private project(seat: number, h: Head, now: number, you: number | null): [number, number, number][] {
    const out: [number, number, number][] = [[h.x, h.y, h.a]]
    const base = this.seen?.speed ?? 88
    const v = speedOf(base, h.flags)
    const end = clamp(this.ahead(now) - h.at, 0, 260)
    const mirror = has(h.flags, MIRROR) ? -1 : 1
    let [x, y, a] = [h.x, h.y, h.a]
    for (let t = 0; t < end; t += 16) {
      const step = Math.min(16, end - t) / 1000
      let turn = turnOf(h.flags)
      if (seat === you) {
        // 照自己按鍵的紀錄；伺服器還沒收到的也算
        let dir: number | null = null
        for (const k of this.keys) if (k.at <= h.at + t) dir = k.dir
        if (dir !== null) turn = dir * mirror
      }
      a += turn * TURN * step
      x += Math.cos(a) * v * step
      y += Math.sin(a) * v * step
      out.push([x, y, a])
    }
    if (has(h.flags, WARP)) {
      const [lo, hi] = [this.inset, this.size - this.inset]
      const wrap = (p: number) => (p < lo ? p + hi - lo : p > hi ? p - hi + lo : p)
      return out.map(([px, py, pa]) => [wrap(px), wrap(py), pa])
    }
    return out
  }

  // ---- 畫 ----

  private place(size: StageSize, watching: boolean) {
    // 直的畫面：場地靠上，下面留給左右兩顆大按鈕，手指才不會擋住；觀戰的人沒有按鈕，放中間
    const pads = !watching && size.h > size.w * 0.95 ? PADS : 0
    const side = Math.min(size.w, size.h - pads)
    this.s = side / this.size
    this.ox = (size.w - side) / 2
    this.oy = watching ? (size.h - side) / 2 : 0
    return side
  }

  draw(ctx: CanvasRenderingContext2D, size: StageSize, f: Frame) {
    const { view, colors: c, dt, now } = f
    this.load(view)
    if (this.colors !== c) {
      this.colors = c
      this.repaint()
    }
    const side = this.place(size, view.you === null)
    this.pads(ctx, size, side, f)
    this.shake = Math.max(0, this.shake - dt * 0.03)
    const jolt = calmMotion() ? 0 : this.shake
    ctx.save()
    ctx.translate(this.ox + (Math.random() - 0.5) * jolt, this.oy + (Math.random() - 0.5) * jolt)
    ctx.beginPath()
    ctx.rect(0, 0, side, side)
    ctx.clip()
    ctx.scale(this.s, this.s)
    this.floor(ctx, f)
    const faded = clamp(1 - (now - this.wiped) / 450, 0, 1)
    if (faded > 0) {
      ctx.globalAlpha = faded
      ctx.drawImage(this.old, 0, 0, this.size, this.size)
      ctx.globalAlpha = 1
    }
    ctx.drawImage(this.layer, 0, 0, this.size, this.size)
    this.drawItems(ctx, f)
    this.walls(ctx, f)
    const order = this.heads.map((_, i) => i).sort((a, b) => Number(a === view.you) - Number(b === view.you))
    for (const seat of order) this.head(ctx, seat, f)
    this.effects(ctx, f)
    ctx.restore()
    this.hud(ctx, side, f)
  }

  /** 場地旁邊（或下面）的左右兩塊：按下去會亮 */
  private pads(ctx: CanvasRenderingContext2D, size: StageSize, side: number, { colors: c, dir, view }: Frame) {
    ctx.fillStyle = c['tr-bg']
    ctx.fillRect(0, 0, size.w, size.h)
    ctx.fillStyle = fade(c['tr-grid'], 0.75)
    ctx.fillRect(0, 0, size.w, size.h)
    if (view.you === null) return
    const below = size.h - side
    const beside = (size.w - side) / 2
    const boxes: [number, number, number, number][] =
      below >= 34
        ? [
            [6, side + 6, size.w / 2 - 9, below - 12],
            [size.w / 2 + 3, side + 6, size.w / 2 - 9, below - 12],
          ]
        : beside >= 30
          ? [
              [6, 6, beside - 12, size.h - 12],
              [size.w - beside + 6, 6, beside - 12, size.h - 12],
            ]
          : []
    boxes.forEach(([x, y, w, h], i) => {
      const on = dir === (i === 0 ? -1 : 1)
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 12)
      ctx.fillStyle = on ? fade(c.accent, 0.85) : fade(c.surface, 0.75)
      ctx.fill()
      ctx.strokeStyle = on ? c.accent : c.border
      ctx.lineWidth = 1.5
      ctx.stroke()
      const r = clamp(Math.min(w, h) * 0.26, 8, 24)
      const [mx, my] = [x + w / 2, y + h / 2]
      const way = i === 0 ? -1 : 1
      ctx.fillStyle = on ? inkOn(c.accent) : c['text-h']
      ctx.globalAlpha = on ? 1 : 0.65
      ctx.beginPath()
      ctx.moveTo(mx + way * r, my)
      ctx.lineTo(mx - way * r * 0.7, my - r)
      ctx.lineTo(mx - way * r * 0.7, my + r)
      ctx.closePath()
      ctx.fill()
      ctx.globalAlpha = 1
    })
  }

  private floor(ctx: CanvasRenderingContext2D, { colors: c }: Frame) {
    ctx.fillStyle = c['tr-bg']
    ctx.fillRect(0, 0, this.size, this.size)
    ctx.strokeStyle = c['tr-grid']
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let v = 20; v < this.size; v += 40) {
      ctx.moveTo(v, 0)
      ctx.lineTo(v, this.size)
      ctx.moveTo(0, v)
      ctx.lineTo(this.size, v)
    }
    ctx.stroke()
  }

  private walls(ctx: CanvasRenderingContext2D, { colors: c, now, view }: Frame) {
    const [b, size] = [this.inset, this.size]
    const me = view.you === null ? undefined : this.heads[view.you]
    if (b > 0) {
      ctx.fillStyle = fade(c.danger, 0.2)
      ctx.beginPath()
      ctx.rect(0, 0, size, size)
      ctx.rect(b, b, size - b * 2, size - b * 2)
      ctx.fill('evenodd')
    }
    const pulse = b > 0 && !calmMotion() ? 0.6 + 0.4 * Math.sin(now / 130) : 1
    ctx.strokeStyle = b > 0 ? fade(c.danger, pulse) : c['text-h']
    ctx.lineWidth = b > 0 ? 4 : 3
    // 自己可以穿牆的時候，牆變成虛線
    if (me?.alive && has(me.flags, WARP)) {
      ctx.strokeStyle = c.ok
      ctx.setLineDash([12, 9])
      ctx.lineDashOffset = -now / 40
    }
    ctx.strokeRect(b + 1.5, b + 1.5, size - b * 2 - 3, size - b * 2 - 3)
    ctx.setLineDash([])
  }

  private drawItems(ctx: CanvasRenderingContext2D, { colors: c, now, font }: Frame) {
    const calm = calmMotion()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const [id, item] of this.items) {
      const age = now - item.born
      const grow = age < 260 ? 0.3 + 0.9 * (age / 260) : 1.2 - 0.2 * clamp((age - 260) / 160, 0, 1)
      const bob = calm ? 0 : Math.sin(now / 320 + id) * 1.4
      const r = ITEM_R * grow
      const color = c[whoColor(ITEMS[item.kind].who)]
      ctx.fillStyle = fade(color, 0.22)
      ctx.beginPath()
      ctx.arc(item.x, item.y + bob, r + 4, 0, TAU)
      ctx.fill()
      ctx.fillStyle = c.surface
      ctx.strokeStyle = color
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.arc(item.x, item.y + bob, r, 0, TAU)
      ctx.fill()
      ctx.stroke()
      ctx.font = `${17 * grow}px ${font}`
      ctx.fillStyle = c['text-h']
      ctx.fillText(ITEMS[item.kind].icon, item.x, item.y + bob + 1)
    }
  }

  private head(ctx: CanvasRenderingContext2D, seat: number, f: Frame) {
    const { view, colors: c, now, dt, names, font } = f
    const h = this.heads[seat]
    if (!h?.alive) return
    const mine = seat === view.you
    const color = c[SEAT_COLORS[seat % 8]]
    const r = radiusOf(h.flags)
    const moving = view.stage === 'play'
    const path = moving ? this.project(seat, h, now, view.you) : [[h.x, h.y, h.a] as [number, number, number]]
    const k = Math.exp(-dt / BLEND)
    h.ex *= k
    h.ey *= k
    // 差距只補在最前面，後面接著已經畫好的線
    const last = path.length - 1
    const shown = path.map(([x, y], i) => [x + (h.ex * i) / Math.max(1, last), y + (h.ey * i) / Math.max(1, last)])
    const [x, y] = shown[last]
    const a = path[last][2]
    if (moving && (h.flags & F_DRAW) !== 0) {
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (const [w, tone] of [
        [r * 2, color],
        [Math.max(0.8, r * 0.7), lighter(color, 0.45)],
      ] as const) {
        ctx.strokeStyle = tone
        ctx.lineWidth = w
        ctx.beginPath()
        shown.forEach(([px, py], i) => {
          const jump = i > 0 && Math.hypot(px - shown[i - 1][0], py - shown[i - 1][1]) > 40
          if (i === 0 || jump) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        })
        ctx.stroke()
      }
    }
    if (moving && has(h.flags, RUSH) && Math.random() < 0.4) this.spark(x, y, 30, lighter(color, 0.4), a + Math.PI)
    const ghost = has(h.flags, GHOST)
    const R = Math.max(r * 1.5, 3.4)
    ctx.globalAlpha = ghost ? 0.5 : 1
    ctx.fillStyle = fade(color, 0.28)
    ctx.beginPath()
    ctx.arc(x, y, R + 3.5, 0, TAU)
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, R, 0, TAU)
    ctx.fill()
    ctx.fillStyle = c['toon-white']
    ctx.beginPath()
    ctx.arc(x + Math.cos(a) * R * 0.25, y + Math.sin(a) * R * 0.25, R * 0.5, 0, TAU)
    ctx.fill()
    ctx.globalAlpha = 1
    if (mine) {
      // 自己的頭多一圈和一個小箭頭，八條線裡才找得到（手機上也要夠大）
      const px = 1 / this.s
      const ring = Math.max(R + 4, 8 * px)
      ctx.strokeStyle = c['text-h']
      ctx.lineWidth = 1.6 * px
      ctx.beginPath()
      ctx.arc(x, y, ring, 0, TAU)
      ctx.stroke()
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(a)
      ctx.fillStyle = c['text-h']
      ctx.beginPath()
      ctx.moveTo(ring + 9 * px, 0)
      ctx.lineTo(ring + 2.5 * px, -4 * px)
      ctx.lineTo(ring + 2.5 * px, 4 * px)
      ctx.fill()
      ctx.restore()
    }
    const ago = now - (this.goAt ?? now)
    const label = view.stage === 'ready' ? 1 : view.stage === 'play' ? clamp(1.6 - ago / 1200, 0, 1) : 0
    if (view.stage === 'ready') {
      // 等一下往哪走
      ctx.strokeStyle = color
      ctx.lineCap = 'round'
      ctx.lineWidth = 2.5
      ctx.setLineDash([1, 6])
      ctx.lineDashOffset = calmMotion() ? 0 : -now / 45
      ctx.beginPath()
      ctx.moveTo(x + Math.cos(a) * (R + 14), y + Math.sin(a) * (R + 14))
      ctx.lineTo(x + Math.cos(a) * (R + 46), y + Math.sin(a) * (R + 46))
      ctx.stroke()
      ctx.setLineDash([])
      if (mine) {
        const pulse = calmMotion() ? 0.4 : (now / 800) % 1
        ctx.strokeStyle = fade(color, 1 - pulse)
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.arc(x, y, R + 5 + pulse * 22, 0, TAU)
        ctx.stroke()
      }
    }
    if (label > 0) {
      const name = mine ? '你' : names[seat]
      ctx.globalAlpha = label
      ctx.font = `700 ${mine ? 15 : 12}px ${font}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const w = ctx.measureText(name).width + 12
      const ly = y + (y > this.size - 40 ? -R - 17 : R + 17)
      const lx = clamp(x, w / 2 + 4, this.size - w / 2 - 4)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(lx - w / 2, ly - 9, w, 18, 9)
      ctx.fill()
      ctx.fillStyle = inkOn(color)
      ctx.fillText(name, lx, ly + 0.5)
      ctx.globalAlpha = 1
    }
  }

  private goAt: number | null = null

  /** 倒數、結果、自己身上的效果 */
  private hud(ctx: CanvasRenderingContext2D, side: number, f: Frame) {
    const { view, colors: c, now, font, play } = f
    const [cx, cy] = [this.ox + side / 2, this.oy + side / 2]
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    const big = (text: string, size: number, color: string, alpha = 1, dy = 0) => {
      ctx.globalAlpha = alpha
      ctx.font = `900 ${size}px ${font}`
      ctx.lineWidth = Math.max(4, size * 0.16)
      ctx.strokeStyle = c['tr-bg']
      ctx.strokeText(text, cx, cy + dy)
      ctx.fillStyle = color
      ctx.fillText(text, cx, cy + dy)
      ctx.globalAlpha = 1
    }
    if (view.stage === 'ready' && view.nextIn !== null) {
      this.goAt = null
      const left = view.nextIn - Math.max(0, this.clock.now(now) - view.clock)
      const n = clamp(Math.ceil(left / 1000), 0, 3)
      if (n > 0 && n !== this.count) {
        this.count = n
        play('count')
      }
      const part = left > 0 ? 1 - (left % 1000) / 1000 : 1
      if (n > 0) big(`${n}`, side * 0.24 * (1.25 - part * 0.3), c.accent, 1 - part * 0.6)
    }
    if (view.stage === 'play') {
      if (this.goAt === null) {
        this.goAt = now
        if (view.stageMs < 1500) play('go')
      }
      const age = now - this.goAt
      if (age < 650 && view.stageMs < 1500) big('走！', side * 0.2 * (1 + age / 1400), c.accent, 1 - age / 650)
    }
    if (view.stage === 'over' || view.stage === 'end') {
      const alive = view.seats.findIndex((s) => s.alive)
      const text = alive < 0 ? '同歸於盡！' : `${alive === view.you ? '你' : `${f.names[alive]} `}活到最後`
      const age = clamp((now - this.shownAt(view, now)) / 260, 0, 1)
      const size = Math.min(side * 0.12, (side * 0.9) / Math.max(4, text.length))
      big(text, size * (0.7 + 0.3 * age), alive < 0 ? c['text-h'] : c[SEAT_COLORS[alive % 8]], age)
    }
    // 自己身上的效果
    const me = view.you === null ? undefined : this.heads[view.you]
    if (view.stage !== 'play' || !me?.alive || view.you === null) return
    const clock = this.clock.now(now)
    let y = this.oy + 10
    ;(this.fx[view.you] ?? []).forEach((until, kind) => {
      const left = until - clock
      if (left <= 0) return
      const info = ITEMS[kind]
      const text = `${info.icon} ${info.name} ${(left / 1000).toFixed(1)}`
      ctx.font = `700 13px ${font}`
      ctx.textAlign = 'left'
      const w = ctx.measureText(text).width + 18
      ctx.globalAlpha = left < 800 && !calmMotion() ? 0.55 + 0.45 * Math.sin(now / 60) : 0.94
      ctx.fillStyle = c[whoColor(info.who)]
      ctx.beginPath()
      ctx.roundRect(this.ox + 10, y, w, 24, 12)
      ctx.fill()
      ctx.fillStyle = inkOn(c[whoColor(info.who)])
      ctx.fillText(text, this.ox + 19, y + 12.5)
      ctx.globalAlpha = 1
      y += 28
    })
  }

  private endKey = ''
  private endAt = 0
  private shownAt(view: TrailsView, now: number): number {
    const key = `${view.game}-${view.round}`
    if (key !== this.endKey) {
      this.endKey = key
      this.endAt = now
    }
    return this.endAt
  }

  private spark(x: number, y: number, push: number, color: string, way?: number) {
    if (calmMotion() && Math.random() < 0.7) return
    const a = way === undefined ? Math.random() * TAU : way + (Math.random() - 0.5) * 0.7
    const v = push * (0.25 + Math.random() * 0.75)
    this.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, span: 350 + Math.random() * 450, size: 1.4 + Math.random() * 2.2, color })
  }

  private effects(ctx: CanvasRenderingContext2D, { dt, colors: c, font }: Frame) {
    const step = dt / 1000
    for (const p of this.sparks) {
      p.life += dt
      p.x += p.vx * step
      p.y += p.vy * step
      p.vx *= 1 - 2.4 * step
      p.vy *= 1 - 2.4 * step
      ctx.fillStyle = fade(p.color, clamp(1.4 - (1.4 * p.life) / p.span, 0, 1))
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, TAU)
      ctx.fill()
    }
    this.sparks = this.sparks.filter((p) => p.life < p.span)
    for (const r of this.rings) {
      r.life += dt
      const k = r.life / 480
      ctx.strokeStyle = fade(r.color || c.accent, clamp(1 - k, 0, 1))
      ctx.lineWidth = 4 * (1 - k) + 0.5
      ctx.beginPath()
      ctx.arc(r.x, r.y, 6 + k * 46, 0, TAU)
      ctx.stroke()
    }
    this.rings = this.rings.filter((r) => r.life < 470)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const p of this.pops) {
      p.life += dt
      const k = p.life / 1100
      const big = p.text.length > 5
      ctx.globalAlpha = clamp(2.4 - k * 2.4, 0, 1)
      ctx.font = `800 ${(big ? 26 : 16) * (k < 0.12 ? 0.5 + k * 5 : 1.1)}px ${font}`
      ctx.lineWidth = 5
      ctx.strokeStyle = c['tr-bg']
      const y = p.y - k * 18
      ctx.strokeText(p.text, p.x, y)
      ctx.fillStyle = c[p.color as keyof Palette] ?? c['text-h']
      ctx.fillText(p.text, p.x, y)
      ctx.globalAlpha = 1
    }
    this.pops = this.pops.filter((p) => p.life < 1100)
  }
}

export const whoColor = (who: 'me' | 'others' | 'all'): 'ok' | 'danger' | 'accent' =>
  who === 'me' ? 'ok' : who === 'others' ? 'danger' : 'accent'
