/**
 * 迷你高爾夫的畫面：由上往下看的球道。球道座標是直的（發球台在下面、洞在上面），畫布比較寬的時候整個轉成橫的
 * （發球台在左邊）。不會動的東西（草皮、牆、沙坑）先畫在一張底圖上，每一格只畫會動的。
 *
 * 球的路線由伺服器算好（shot 事件），照時間播；風車和門也照同一個時間轉，所以打中葉片的瞬間對得起來。
 */

import {
  calmMotion,
  clamp,
  darker,
  fade,
  inkOn,
  lerp,
  lighter,
  mix,
  SEAT_COLORS,
  type StageSize,
} from '../shared/stage'
import { BALL, closest, FRAME_MS, HIT, rollFar, type Course, type GolfEvent, type GolfView, type P, type Zone } from './types'

export const COLORS = [
  ...SEAT_COLORS,
  'toon-white',
  'toon-ink',
  'golf-rough',
  'golf-green',
  'golf-green-b',
  'golf-wall',
  'golf-wall-top',
  'golf-sand',
  'golf-water',
  'golf-boost',
  'golf-portal-a',
  'golf-portal-b',
  'golf-hole',
  'accent',
  'danger',
  'td-gold',
  'surface',
  'text-h',
] as const
export type Palette = Record<(typeof COLORS)[number], string>

export type Sound = 'putt' | 'wall' | 'spring' | 'cup' | 'ace' | 'splash' | 'portal' | 'win' | 'lose' | 'start'

export type Aim = { angle: number; power: number }

export type Frame = {
  view: GolfView
  /** 這一洞開始後幾毫秒 */
  clock: number
  /** 這個階段過了幾毫秒 */
  t: number
  now: number
  dt: number
  aim: Aim | null
  canShoot: boolean
  names: string[]
  colors: Palette
  font: string
  play: (sound: Sound) => void
}

type Shot = GolfEvent & { recv: number; marks: { at: number; sound: Sound }[]; next: number; ended: boolean }
type Dot = { x: number; y: number; vx: number; vy: number; life: number; span: number; size: number; color: string; drop?: boolean }
type Pop = { x: number; y: number; text: string; color: string; life: number }

const TAU = Math.PI * 2
const WALL = 8

export class Scene {
  private size: StageSize = { w: 1, h: 1 }
  private box = { x: 0, y: 0, w: 1, h: 1 }
  private s = 1
  private wide = false
  private ox = 0
  private oy = 0
  private base: HTMLCanvasElement | null = null
  private baseKey: unknown[] = []
  private shots = new Map<number, Shot>()
  private dots: Dot[] = []
  private pops: Pop[] = []
  private bumped = new Map<number, number>()
  private key = ''

  // ---- 座標 ----

  private at(x: number, y: number): [number, number] {
    const { box: b, s } = this
    return this.wide ? [this.ox + (b.y + b.h - y) * s, this.oy + (x - b.x) * s] : [this.ox + (x - b.x) * s, this.oy + (y - b.y) * s]
  }

  /** 畫面上拖的方向 → 球道上的角度 */
  angleOf(dx: number, dy: number): number {
    return this.wide ? Math.atan2(-dx, dy) : Math.atan2(dy, dx)
  }

  /** 畫布上的一段路是球道上的多少 */
  get scale() {
    return this.s
  }

  private fit(size: StageSize, course: Course) {
    this.size = size
    const xs = course.rooms.flat().map((p) => p[0])
    const ys = course.rooms.flat().map((p) => p[1])
    const [x, y] = [Math.min(...xs) - 14, Math.min(...ys) - 14]
    this.box = { x, y, w: Math.max(...xs) + 14 - x, h: Math.max(...ys) + 14 - y }
    this.wide = size.w > size.h * 1.02
    const [w, h] = this.wide ? [this.box.h, this.box.w] : [this.box.w, this.box.h]
    this.s = Math.min(size.w / w, size.h / h)
    this.ox = (size.w - w * this.s) / 2
    this.oy = (size.h - h * this.s) / 2
  }

  // ---- 事件 ----

  /** 伺服器送來一桿 */
  add(event: GolfEvent, view: GolfView | null, now: number) {
    if (view && event.hole !== view.hole) return
    const { path } = event
    const marks: Shot['marks'] = []
    let last = -9
    // 從路線看出撞牆、彈簧柱、傳送門
    for (let i = 1; i < path.length / 2 - 1; i++) {
      const [ax, ay] = [path[i * 2] - path[i * 2 - 2], path[i * 2 + 1] - path[i * 2 - 1]]
      const [bx, by] = [path[i * 2 + 2] - path[i * 2], path[i * 2 + 3] - path[i * 2 + 1]]
      const [a, b] = [Math.hypot(ax, ay), Math.hypot(bx, by)]
      if (b > 40) {
        marks.push({ at: i, sound: 'portal' })
        last = i
        continue
      }
      if (i - last < 3 || a < 0.6 || b < 0.4 || a > 40) continue
      if ((ax * bx + ay * by) / (a * b) < 0.86) {
        const spring = view?.course.bumpers.some(
          ([x, y, r]) => Math.hypot(path[i * 2] - x, path[i * 2 + 1] - y) < r + BALL + 12,
        )
        marks.push({ at: i, sound: spring ? 'spring' : 'wall' })
        last = i
      }
    }
    this.shots.set(event.seat, { ...event, recv: now, marks, next: 0, ended: false })
  }

  /** 這一桿播到第幾點；剛收到時追快一點，追上之後和風車同步 */
  private progress(shot: Shot, clock: number, now: number): number {
    return Math.min((now - shot.recv) * 1.7 + 25, Math.max(clock - shot.at, 25)) / FRAME_MS
  }

  /** 這顆球還在播（或伺服器說還在滾） */
  busy(seat: number): boolean {
    const shot = this.shots.get(seat)
    return shot !== undefined && !shot.ended
  }

  draw(ctx: CanvasRenderingContext2D, size: StageSize, f: Frame) {
    const { view, colors: c } = f
    const course = view.course
    this.fit(size, course)
    const key = `${view.game}-${view.hole}`
    if (key !== this.key) {
      this.key = key
      this.shots.clear()
      this.dots = []
      this.pops = []
      f.play('start')
    }
    this.paintBase(course, c)
    if (this.base) ctx.drawImage(this.base, 0, 0, size.w, size.h)
    this.moving(ctx, f)
    this.cup(ctx, course.cup, c)
    const balls = this.balls(f)
    if (f.aim && view.you !== null && f.canShoot) this.aimLine(ctx, view.you, f)
    for (const b of balls) if (b.seat !== view.you) this.ball(ctx, b, f)
    for (const b of balls) if (b.seat === view.you) this.ball(ctx, b, f)
    this.above(ctx, f)
    this.flag(ctx, course.cup, f)
    this.effects(ctx, f)
  }

  // ---- 底圖 ----

  private path(ctx: CanvasRenderingContext2D, points: P[], close: boolean) {
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(...this.at(x, y))
    if (close) ctx.closePath()
  }

  private zone(ctx: CanvasRenderingContext2D, [x, y, w, h]: Zone, grow = 0) {
    ctx.beginPath()
    if (h === 0) {
      ctx.arc(...this.at(x, y), (w + grow) * this.s, 0, TAU)
      return
    }
    const [x0, y0] = this.at(x - grow, y - grow)
    const [x1, y1] = this.at(x + w + grow, y + h + grow)
    ctx.roundRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0), 7 * this.s)
  }

  private paintBase(course: Course, c: Palette) {
    const { w, h } = this.size
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const key = [course.name, w, h, dpr, c]
    if (this.base && key.every((k, i) => k === this.baseKey[i])) return
    this.baseKey = key
    this.base ??= document.createElement('canvas')
    this.base.width = Math.max(1, Math.round(w * dpr))
    this.base.height = Math.max(1, Math.round(h * dpr))
    const ctx = this.base.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const s = this.s
    ctx.fillStyle = c['golf-rough']
    ctx.fillRect(0, 0, w, h)
    // 球道外的草叢
    ctx.lineCap = 'round'
    ctx.lineWidth = 1.6
    for (let i = 0; i < 150; i++) {
      const [x, y] = [((i * 97.3) % 1000) * (w / 1000), ((i * 57.7 + i * i * 0.31) % 1000) * (h / 1000)]
      ctx.strokeStyle = i % 2 ? lighter(c['golf-rough'], 0.12) : darker(c['golf-rough'], 0.14)
      ctx.beginPath()
      ctx.moveTo(x - 4, y - 5)
      ctx.lineTo(x, y)
      ctx.lineTo(x + 4, y - 6)
      ctx.stroke()
    }
    for (const room of course.rooms) {
      ctx.save()
      this.path(ctx, room, true)
      ctx.shadowColor = 'rgb(0 0 0 / 0.35)'
      ctx.shadowBlur = 14 * s
      ctx.shadowOffsetY = 5 * s * dpr
      ctx.fillStyle = c['golf-green']
      ctx.fill()
      ctx.restore()
      ctx.save()
      this.path(ctx, room, true)
      ctx.clip()
      // 剪草的格紋
      ctx.fillStyle = c['golf-green-b']
      for (let gx = 0; gx < course.size[0]; gx += 25) {
        for (let gy = 0; gy < course.size[1]; gy += 25) {
          if ((gx + gy) % 50 === 0) continue
          const [x0, y0] = this.at(gx, gy)
          const [x1, y1] = this.at(gx + 25, gy + 25)
          ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) + 0.5, Math.abs(y1 - y0) + 0.5)
        }
      }
      ctx.restore()
    }
    ctx.save()
    this.clipRooms(ctx, course)
    for (const z of course.ice) {
      this.zone(ctx, z)
      ctx.fillStyle = lighter(c['golf-water'], 0.72, 0.9)
      ctx.fill()
    }
    for (const z of course.sand) {
      this.zone(ctx, z, 2)
      ctx.fillStyle = darker(c['golf-sand'], 0.16)
      ctx.fill()
      this.zone(ctx, z, -1)
      ctx.fillStyle = c['golf-sand']
      ctx.fill()
      ctx.save()
      ctx.clip()
      for (let i = 0; i < 60; i++) {
        const a = i * 2.4
        const r = Math.sqrt(i / 60) * Math.max(z[2], z[3]) * 0.95
        const [px, py] = this.at((z[3] === 0 ? z[0] : z[0] + z[2] / 2) + Math.cos(a) * r, (z[3] === 0 ? z[1] : z[1] + z[3] / 2) + Math.sin(a) * r)
        ctx.fillStyle = darker(c['golf-sand'], 0.2, 0.6)
        ctx.beginPath()
        ctx.arc(px, py, 1.1 * s, 0, TAU)
        ctx.fill()
      }
      ctx.restore()
    }
    for (const z of course.water) {
      this.zone(ctx, z, 3)
      ctx.fillStyle = darker(c['golf-green-b'], 0.3)
      ctx.fill()
      this.zone(ctx, z)
      ctx.fillStyle = c['golf-water']
      ctx.fill()
    }
    for (const [z, [ax, ay]] of course.slopes) {
      // 斜坡：高的那邊亮、低的那邊暗
      const [mx, my] = [z[0] + z[2] / 2, z[1] + z[3] / 2]
      const k = Math.hypot(ax, ay)
      const [ux, uy] = [(ax / k) * (z[2] / 2), (ay / k) * (z[3] / 2)]
      const g = ctx.createLinearGradient(...this.at(mx - ux, my - uy), ...this.at(mx + ux, my + uy))
      g.addColorStop(0, lighter(c['golf-green'], 0.4, 0.75))
      g.addColorStop(1, darker(c['golf-green'], 0.38, 0.6))
      ctx.fillStyle = g
      this.zone(ctx, z)
      ctx.fill()
    }
    ctx.restore()
    // 發球台
    const [tx, ty] = this.at(...course.tee)
    ctx.fillStyle = darker(c['golf-green'], 0.22, 0.55)
    ctx.beginPath()
    ctx.roundRect(tx - 17 * s, ty - 17 * s, 34 * s, 34 * s, 6 * s)
    ctx.fill()
    // 牆：先畫側面（往下一點），再畫上面
    const lines: [P[], boolean][] = [
      ...course.rooms.map((r): [P[], boolean] => [r, true]),
      ...course.walls.map((r): [P[], boolean] => [r, false]),
    ]
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    for (const [drop, color, width] of [
      [4.5, darker(c['golf-wall'], 0.3), WALL + 1],
      [2.5, c['golf-wall'], WALL],
      [0, c['golf-wall-top'], WALL],
      [-1, lighter(c['golf-wall-top'], 0.22), WALL * 0.32],
    ] as const) {
      ctx.save()
      ctx.translate(0, drop * s)
      ctx.strokeStyle = color
      ctx.lineWidth = width * s
      for (const [line, close] of lines) {
        this.path(ctx, line, close)
        ctx.stroke()
      }
      for (const block of course.blocks) {
        this.path(ctx, block, true)
        if (drop >= 0) {
          ctx.fillStyle = color
          ctx.fill()
        }
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  /** 沙坑、水池、斜坡這些不要畫到球道外面 */
  private clipRooms(ctx: CanvasRenderingContext2D, course: Course) {
    ctx.beginPath()
    for (const room of course.rooms) {
      room.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(...this.at(x, y)) : ctx.lineTo(...this.at(x, y))))
      ctx.closePath()
    }
    ctx.clip()
  }

  // ---- 會動的地面：水波、斜坡和加速帶的箭頭、傳送門、彈簧柱 ----

  private moving(ctx: CanvasRenderingContext2D, { view, now, colors: c }: Frame) {
    const { course } = view
    const s = this.s
    const calm = calmMotion()
    ctx.save()
    this.clipRooms(ctx, course)
    ctx.lineCap = 'round'
    for (const z of course.water) {
      ctx.save()
      this.zone(ctx, z)
      ctx.clip()
      ctx.strokeStyle = lighter(c['golf-water'], 0.45, 0.7)
      ctx.lineWidth = 1.8 * s
      const [cx, cy] = z[3] === 0 ? [z[0], z[1]] : [z[0] + z[2] / 2, z[1] + z[3] / 2]
      const wide = z[3] === 0 ? z[2] : Math.max(z[2], z[3]) / 2
      for (let i = 0; i < 9; i++) {
        const a = i * 2.399
        const r = Math.sqrt((i + 0.5) / 9) * wide
        const drift = calm ? 0 : Math.sin(now / 900 + i) * 5
        const [px, py] = this.at(cx + Math.cos(a) * r + drift, cy + Math.sin(a) * r)
        ctx.beginPath()
        ctx.moveTo(px - 7 * s, py)
        ctx.quadraticCurveTo(px, py - 4 * s, px + 7 * s, py)
        ctx.stroke()
      }
      ctx.restore()
    }
    for (const z of course.ice) {
      ctx.save()
      this.zone(ctx, z)
      ctx.clip()
      ctx.strokeStyle = 'rgb(255 255 255 / 0.75)'
      ctx.lineWidth = 2 * s
      for (let i = 0; i < 6; i++) {
        const x = z[0] + ((i * 61) % Math.max(1, z[2] - 20)) + 8
        const y = z[1] + ((i * 43) % Math.max(1, z[3] - 20)) + 14
        ctx.beginPath()
        ctx.moveTo(...this.at(x, y))
        ctx.lineTo(...this.at(x + 12, y - 9))
        ctx.stroke()
      }
      ctx.restore()
    }
    const arrows = (z: Zone, dir: P, gap: number, speed: number, color: string, width: number) => {
      ctx.save()
      this.zone(ctx, z)
      ctx.clip()
      ctx.strokeStyle = color
      ctx.lineWidth = width * s
      ctx.lineJoin = 'round'
      const k = Math.hypot(...dir)
      const [ux, uy] = [dir[0] / k, dir[1] / k]
      const shift = calm ? 0 : ((now / 1000) * speed) % gap
      const [cx, cy] = [z[0] + z[2] / 2, z[1] + z[3] / 2]
      const long = Math.max(z[2], z[3]) / 2 + gap
      const side = Math.min(z[2], z[3]) > 90 ? [-36, 0, 36] : [0]
      for (const off of side) {
        for (let d = -long + shift; d < long; d += gap) {
          const [x, y] = [cx + ux * d - uy * off, cy + uy * d + ux * off]
          ctx.beginPath()
          ctx.moveTo(...this.at(x - ux * 8 - uy * 9, y - uy * 8 + ux * 9))
          ctx.lineTo(...this.at(x, y))
          ctx.lineTo(...this.at(x - ux * 8 + uy * 9, y - uy * 8 - ux * 9))
          ctx.stroke()
        }
      }
      ctx.restore()
    }
    for (const [z, dir] of course.slopes) arrows(z, dir, 30, 16, 'rgb(255 255 255 / 0.4)', 3)
    for (const [z, dir] of course.boosts) {
      this.zone(ctx, z)
      ctx.fillStyle = darker(c['golf-boost'], 0.5, 0.5)
      ctx.fill()
      arrows(z, dir, 17, 70, c['golf-boost'], 4.5)
    }
    ctx.restore()
    course.portals.forEach(([a, b], i) => {
      const color = i % 2 ? c['golf-portal-b'] : c['golf-portal-a']
      for (const p of [a, b]) {
        const [px, py] = this.at(...p)
        ctx.fillStyle = darker(color, 0.55)
        ctx.beginPath()
        ctx.arc(px, py, 14 * s, 0, TAU)
        ctx.fill()
        ctx.lineWidth = 3 * s
        for (let k = 0; k < 3; k++) {
          const turn = (calm ? 0 : now / 260) + (k * TAU) / 3
          ctx.strokeStyle = lighter(color, 0.15 + k * 0.2)
          ctx.beginPath()
          for (let q = 0; q <= 10; q++) {
            const r = (13 - q * 1.15) * s
            ctx.lineTo(px + Math.cos(turn + q * 0.32) * r, py + Math.sin(turn + q * 0.32) * r)
          }
          ctx.stroke()
        }
      }
    })
    course.bumpers.forEach(([x, y, r], i) => {
      const [px, py] = this.at(x, y)
      const hit = clamp(1 - (now - (this.bumped.get(i) ?? -9999)) / 260, 0, 1)
      const rr = r * s * (1 + hit * 0.22)
      ctx.fillStyle = 'rgb(0 0 0 / 0.25)'
      ctx.beginPath()
      ctx.arc(px, py + 4 * s, rr, 0, TAU)
      ctx.fill()
      for (const [k, color] of [
        [1, c.danger],
        [0.74, c['toon-white']],
        [0.48, hit > 0 ? c['td-gold'] : c.danger],
      ] as const) {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(px, py, rr * k, 0, TAU)
        ctx.fill()
      }
    })
  }

  private cup(ctx: CanvasRenderingContext2D, cup: P, c: Palette) {
    const [x, y] = this.at(...cup)
    ctx.fillStyle = 'rgb(255 255 255 / 0.55)'
    ctx.beginPath()
    ctx.arc(x, y, 11.5 * this.s, 0, TAU)
    ctx.fill()
    ctx.fillStyle = c['golf-hole']
    ctx.beginPath()
    ctx.arc(x, y, 9.5 * this.s, 0, TAU)
    ctx.fill()
  }

  private flag(ctx: CanvasRenderingContext2D, cup: P, { now, colors: c, view }: Frame) {
    const [x, y] = this.at(...cup)
    const s = this.s
    // 球快進洞時旗子變透明，才看得到洞
    const near = view.seats.some((b) => !b.holed && Math.hypot(b.x - cup[0], b.y - cup[1]) < 60)
    ctx.globalAlpha = near ? 0.45 : 1
    ctx.strokeStyle = c['toon-white']
    ctx.lineWidth = 2.4 * s
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x, y - 46 * s)
    ctx.stroke()
    const wave = calmMotion() ? 0 : Math.sin(now / 240) * 2.5 * s
    ctx.fillStyle = c.accent
    ctx.beginPath()
    ctx.moveTo(x, y - 46 * s)
    ctx.quadraticCurveTo(x + 13 * s, y - 45 * s + wave, x + 25 * s, y - 38 * s + wave)
    ctx.quadraticCurveTo(x + 12 * s, y - 34 * s - wave, x, y - 29 * s)
    ctx.fill()
    ctx.globalAlpha = 1
  }

  /** 蓋在球上面的：風車、移動的門 */
  private above(ctx: CanvasRenderingContext2D, { view, clock, colors: c }: Frame) {
    const s = this.s
    const t = clock / 1000
    const plank = (a: P, b: P, width: number, color: string) => {
      ctx.lineCap = 'round'
      for (const [drop, tone] of [
        [5, 'rgb(0 0 0 / 0.28)'],
        [2, darker(color, 0.35)],
        [0, color],
      ] as const) {
        const [ax, ay] = this.at(...a)
        const [bx, by] = this.at(...b)
        ctx.strokeStyle = tone
        ctx.lineWidth = width * s
        ctx.beginPath()
        ctx.moveTo(ax, ay + drop * s)
        ctx.lineTo(bx, by + drop * s)
        ctx.stroke()
      }
    }
    for (const [hub, len, arms, spin] of view.course.mills) {
      for (let k = 0; k < arms; k++) {
        const a = spin * t + (TAU * k) / arms
        const tip: P = [hub[0] + Math.cos(a) * len, hub[1] + Math.sin(a) * len]
        plank(hub, tip, WALL, k % 2 ? c['toon-white'] : c.accent)
      }
      const [x, y] = this.at(...hub)
      ctx.fillStyle = c['golf-wall']
      ctx.beginPath()
      ctx.arc(x, y, 9 * s, 0, TAU)
      ctx.fill()
      ctx.fillStyle = c['td-gold']
      ctx.beginPath()
      ctx.arc(x, y, 4.5 * s, 0, TAU)
      ctx.fill()
    }
    for (const [a, b, move, period] of view.course.gates) {
      const k = Math.sin((TAU * t) / period)
      plank([a[0] + move[0] * k, a[1] + move[1] * k], [b[0] + move[0] * k, b[1] + move[1] * k], WALL, c.danger)
    }
  }

  // ---- 球 ----

  private balls(f: Frame) {
    const { view, clock, now, play, colors: c } = f
    return view.seats.flatMap((seat, i) => {
      const shot = this.shots.get(i)
      if (!shot || (shot.ended && !seat.rolling)) {
        // 進洞的球不見了；還沒開始打的疊在發球台上
        if (seat.holed || view.stage === 'hole' || view.stage === 'end') return []
        return [{ seat: i, x: seat.x, y: seat.y, k: 1, tail: [] as P[] }]
      }
      const last = shot.path.length / 2 - 1
      const at = this.progress(shot, clock, now)
      const mine = i === view.you
      while (shot.next < shot.marks.length && shot.marks[shot.next].at <= at) {
        const m = shot.marks[shot.next++]
        const [x, y] = [shot.path[m.at * 2], shot.path[m.at * 2 + 1]]
        if (m.sound === 'spring') {
          view.course.bumpers.forEach(([bx, by, r], b) => {
            if (Math.hypot(bx - x, by - y) < r + BALL + 12) this.bumped.set(b, now)
          })
        }
        if (mine) play(m.sound)
      }
      const j = clamp(Math.floor(at), 0, last)
      const next = Math.min(last, j + 1)
      const k = clamp(at - j, 0, 1)
      const [ax, ay, bx, by] = [shot.path[j * 2], shot.path[j * 2 + 1], shot.path[next * 2], shot.path[next * 2 + 1]]
      const jump = Math.hypot(bx - ax, by - ay) > 40
      const [x, y] = jump ? [ax, ay] : [lerp(ax, bx, k), lerp(ay, by, k)]
      if (at >= last && !shot.ended) {
        shot.ended = true
        if (shot.fate === 'water') {
          for (let n = 0; n < 18; n++) this.spray(x, y, 70, lighter(c['golf-water'], 0.5))
          this.pops.push({ x, y, text: '噗通！+1 桿', color: c['golf-water'], life: 0 })
          if (mine) play('splash')
        } else if (shot.fate === 'cup') {
          const strokes = seat.strokes
          const color = c[SEAT_COLORS[i % 8]]
          for (let n = 0; n < (strokes === 1 ? 60 : 22); n++) this.spray(x, y, strokes === 1 ? 190 : 110, n % 2 ? color : c['td-gold'])
          this.pops.push({ x, y, text: strokes === 1 ? '一桿進洞！！' : '進洞！', color: c['td-gold'], life: 0 })
          play(strokes === 1 ? 'ace' : 'cup')
        }
      }
      if (shot.ended && shot.fate !== 'rest') return []
      const tail: P[] = []
      for (let n = 0; n < 8 && j - n >= 0; n++) tail.push([shot.path[(j - n) * 2], shot.path[(j - n) * 2 + 1]])
      const drop = shot.fate === 'cup' && at > last - 2 ? clamp(last - at, 0.3, 1) : 1
      return [{ seat: i, x, y, k: drop, tail }]
    })
  }

  private ball(ctx: CanvasRenderingContext2D, b: { seat: number; x: number; y: number; k: number; tail: P[] }, f: Frame) {
    const { view, colors: c, now, names, font, canShoot, aim } = f
    const s = this.s
    const mine = b.seat === view.you
    const color = c[SEAT_COLORS[b.seat % 8]]
    const [x, y] = this.at(b.x, b.y)
    const r = Math.max(BALL * s, 4.5) * b.k * (mine ? 1.12 : 1)
    ctx.globalAlpha = mine ? 1 : 0.72
    ctx.lineCap = 'round'
    for (let i = 1; i < b.tail.length; i++) {
      const [p, q] = [b.tail[i - 1], b.tail[i]]
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 40) break
      ctx.strokeStyle = fade(color, 0.5 * (1 - i / b.tail.length))
      ctx.lineWidth = r * 1.5 * (1 - i / b.tail.length)
      ctx.beginPath()
      ctx.moveTo(...this.at(...p))
      ctx.lineTo(...this.at(...q))
      ctx.stroke()
    }
    if (mine && canShoot && !aim) {
      const pulse = calmMotion() ? 0.5 : (now / 900) % 1
      ctx.strokeStyle = fade(color, 1 - pulse)
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.arc(x, y, r + 3 + pulse * 13, 0, TAU)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgb(0 0 0 / 0.3)'
    ctx.beginPath()
    ctx.arc(x + 1, y + r * 0.45, r, 0, TAU)
    ctx.fill()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
    ctx.fill()
    ctx.strokeStyle = c['toon-white']
    ctx.lineWidth = mine ? 2 : 1.2
    ctx.stroke()
    ctx.fillStyle = 'rgb(255 255 255 / 0.75)'
    ctx.beginPath()
    ctx.arc(x - r * 0.32, y - r * 0.36, r * 0.28, 0, TAU)
    ctx.fill()
    // 名字只標別人的；都疊在發球台上時不標，會糊成一團
    const [tx, ty] = view.course.tee
    if (!mine && view.stage === 'play' && Math.hypot(b.x - tx, b.y - ty) > 14) {
      ctx.font = `600 10px ${font}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const name = names[b.seat].length > 5 ? `${names[b.seat].slice(0, 4)}…` : names[b.seat]
      const w = ctx.measureText(name).width + 8
      ctx.fillStyle = darker(color, 0.15, 0.85)
      ctx.beginPath()
      ctx.roundRect(x - w / 2, y + r + 3, w, 14, 7)
      ctx.fill()
      ctx.fillStyle = inkOn(darker(color, 0.15))
      ctx.fillText(name, x, y + r + 10.5)
    }
    ctx.globalAlpha = 1
  }

  /** 瞄準線：畫到會停下來的地方，或第一面牆（再往反彈的方向畫一小段） */
  private aimLine(ctx: CanvasRenderingContext2D, seat: number, { view, aim, colors: c }: Frame) {
    if (!aim) return
    const { course } = view
    const b = view.seats[seat]
    const walls: [P, P][] = []
    for (const poly of [...course.rooms, ...course.blocks]) poly.forEach((p, i) => walls.push([p, poly[(i + 1) % poly.length]]))
    for (const line of course.walls) for (let i = 1; i < line.length; i++) walls.push([line[i - 1], line[i]])
    let [x, y] = [b.x, b.y]
    let [dx, dy] = [Math.cos(aim.angle), Math.sin(aim.angle)]
    const far = rollFar(aim.power)
    const points: [number, number, number][] = []
    let bounced = 0
    for (let d = 0; d < far && points.length < 200; d += 3) {
      x += dx * 3
      y += dy * 3
      for (const [p, q] of walls) {
        const [wx, wy] = closest(p, q, x, y)
        const gap = Math.hypot(x - wx, y - wy)
        if (gap >= HIT || gap < 1e-6) continue
        const [nx, ny] = [(x - wx) / gap, (y - wy) / gap]
        const into = dx * nx + dy * ny
        if (into < 0) {
          dx -= 2 * into * nx
          dy -= 2 * into * ny
          x = wx + nx * HIT
          y = wy + ny * HIT
          bounced += 1
          break
        }
      }
      // 反彈之後只畫一小段，再多就要自己想像
      if (bounced > 1 || (bounced === 1 && points.filter((p) => p[2] === 1).length > 14)) break
      points.push([x, y, bounced])
    }
    const gold = lighter(c['td-gold'], 0.3)
    const color = mix(mix(c['toon-white'], gold, clamp(aim.power * 2, 0, 1)), c.danger, clamp(aim.power * 2 - 1, 0, 1))
    points.forEach(([px, py, n], i) => {
      if (i % 3 !== 2) return
      const [sx, sy] = this.at(px, py)
      ctx.fillStyle = fade(color, n ? 0.45 : 0.95)
      ctx.strokeStyle = 'rgb(0 0 0 / 0.35)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(sx, sy, Math.max(1.8, 2.6 * this.s), 0, TAU)
      ctx.fill()
      ctx.stroke()
    })
    // 力道
    const [bx, by] = this.at(b.x, b.y)
    ctx.strokeStyle = 'rgb(0 0 0 / 0.35)'
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(bx, by, 17, 0, TAU)
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.arc(bx, by, 17, -Math.PI / 2, -Math.PI / 2 + TAU * aim.power)
    ctx.stroke()
  }

  // ---- 水花、彩帶、字 ----

  private spray(x: number, y: number, push: number, color: string) {
    if (calmMotion() && Math.random() < 0.7) return
    const a = Math.random() * TAU
    const v = push * (0.3 + Math.random() * 0.7)
    this.dots.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, span: 500 + Math.random() * 500, size: 2 + Math.random() * 2.6, color })
  }

  private effects(ctx: CanvasRenderingContext2D, { dt, font, colors: c }: Frame) {
    const step = dt / 1000
    for (const d of this.dots) {
      d.life += dt
      d.x += d.vx * step
      d.y += d.vy * step
      d.vx *= 1 - 2.2 * step
      d.vy *= 1 - 2.2 * step
      const [x, y] = this.at(d.x, d.y)
      ctx.fillStyle = fade(d.color, clamp(1.4 - (1.4 * d.life) / d.span, 0, 1))
      ctx.beginPath()
      ctx.arc(x, y, d.size * this.s, 0, TAU)
      ctx.fill()
    }
    this.dots = this.dots.filter((d) => d.life < d.span)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const p of this.pops) {
      p.life += dt
      const k = p.life / 1500
      const [x, y] = this.at(p.x, p.y)
      const size = 19 * (k < 0.1 ? 0.5 + k * 6 : 1.1)
      ctx.globalAlpha = clamp(2.6 - k * 2.6, 0, 1)
      ctx.font = `800 ${size}px ${font}`
      ctx.lineWidth = 5
      ctx.strokeStyle = c['toon-ink']
      const px = clamp(x, 60, this.size.w - 60)
      const py = clamp(y - 30 - k * 24, 14, this.size.h - 14)
      ctx.strokeText(p.text, px, py)
      ctx.fillStyle = lighter(p.color, 0.3)
      ctx.fillText(p.text, px, py)
      ctx.globalAlpha = 1
    }
    this.pops = this.pops.filter((p) => p.life < 1500)
  }
}
