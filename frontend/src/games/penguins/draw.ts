/**
 * 企鵝相撲的畫面：六角冰塊拼成的浮冰、穿丁字褲的企鵝、箭頭和水花，全部畫在一張 2D 畫布上（斜斜往下看）。
 *
 * 世界座標和伺服器一樣（六角形邊長 1，x 往右、y 往下），z 往上；畫面上 y 乘 `tilt` 壓扁、z 往上移。
 * 滑行那一段伺服器一次把整個過程送來（view.replay），這裡照時間播。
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
import { center, glide, hexAt, radius, type Aim, type Hex, type PenguinsView } from './types'

export const COLORS = [
  ...SEAT_COLORS,
  'toon-blush',
  'pg-sea',
  'pg-wave',
  'pg-ice',
  'pg-ice-side',
  'pg-crack',
  'pg-body',
  'pg-belly',
  'pg-beak',
  'danger',
  'ok',
  'warn',
  'td-gold',
] as const
export type Palette = Record<(typeof COLORS)[number], string>

export type Sound = 'lock' | 'crack' | 'launch' | 'bump' | 'slam' | 'splash' | 'eat' | 'land' | 'win' | 'lose'

export type Frame = {
  view: PenguinsView
  /** 這個階段過了幾毫秒 */
  t: number
  now: number
  dt: number
  /** 還沒送出去或已經鎖定的瞄準（只有自己的） */
  aim: Aim | null
  names: string[]
  colors: Palette
  font: string
  play: (sound: Sound) => void
}

/** 冰塊浮在水面上多高 */
const ICE = 0.5
const TAU = Math.PI * 2
/** 掉下去到碰到水面幾毫秒 */
const DROP = 330

type Dot = {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  span: number
  size: number
  color: string
  /** 一圈往外擴的水波，不是一顆 */
  ring?: boolean
}
type Pop = { x: number; y: number; z: number; text: string; color: string; life: number }

type Pose = {
  seat: number
  x: number
  y: number
  z: number
  fat: number
  /** 面向哪裡（弧度） */
  face: number
  speed: number
  swim: boolean
  /** 0～1，掉進水裡之前翻滾 */
  tumble: number
  squash: number
}

const hash = (a: number, b: number) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return v - Math.floor(v)
}

export class Scene {
  private cam = { x: 0, y: 0, s: 0, tilt: 0.7, ox: 0, oy: 0 }
  private dots: Dot[] = []
  private pops: Pop[] = []
  private shake = 0
  private key = ''
  private fired = { hits: 0, falls: 0, eats: 0 }
  private entered = ''
  private face: number[] = []
  /** 掉進水裡之後漂回畫面裡的進度（0～1） */
  private back: number[] = []

  /** 畫面上的點 → 冰面上的座標 */
  unproject(px: number, py: number): [number, number] {
    const { x, y, s, tilt, ox, oy } = this.cam
    return [x + (px - ox) / s, y + ((py - oy) / s + ICE) / tilt]
  }

  /** 畫面上拖的方向 → 冰面上的角度 */
  angleOf(dx: number, dy: number): number {
    return Math.atan2(dy / this.cam.tilt, dx)
  }

  private at(x: number, y: number, z = 0): [number, number] {
    const c = this.cam
    return [c.ox + (x - c.x) * c.s, c.oy + ((y - c.y) * c.tilt - z) * c.s]
  }

  /** 鏡頭對準還沒沉的冰，冰越少拉得越近 */
  private look(view: PenguinsView, size: StageSize, dt: number) {
    const tiles: Hex[] = view.tiles.map(([q, r]) => [q, r])
    if (view.stage === 'sink') tiles.push(...view.sinking)
    if (tiles.length === 0) return
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const [q, r] of tiles) {
      const [x, y] = center(q, r)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    const wide = Math.max(x1 - x0 + 3.2, 10)
    const deep = Math.max(y1 - y0 + 2.6, 8)
    // 上面留一隻企鵝高，下面留冰塊的側面和名牌
    const tall = 2.9
    const tilt = clamp((size.h * wide) / size.w - tall, deep * 0.56, deep * 0.86) / deep
    const s = Math.min(size.w / wide, size.h / (deep * tilt + tall))
    const cam = this.cam
    const k = cam.s === 0 ? 1 : 1 - Math.exp(-dt / 260)
    cam.x = lerp(cam.x, (x0 + x1) / 2, k)
    cam.y = lerp(cam.y, (y0 + y1) / 2, k)
    cam.s = lerp(cam.s, s, k)
    cam.tilt = lerp(cam.tilt, tilt, k)
    const jolt = this.shake > 0.1 && !calmMotion() ? this.shake : 0
    cam.ox = size.w / 2 + (Math.random() - 0.5) * jolt
    cam.oy = size.h / 2 + 0.62 * cam.s + (Math.random() - 0.5) * jolt
    this.shake *= Math.exp(-dt / 90)
  }

  private burst(x: number, y: number, z: number, n: number, color: string, push: number, size = 0.09) {
    if (calmMotion()) n = Math.ceil(n / 3)
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU
      const v = push * (0.4 + Math.random() * 0.8)
      this.dots.push({
        x,
        y,
        z,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        vz: push * (0.5 + Math.random()),
        life: 0,
        span: 420 + Math.random() * 380,
        size: size * (0.6 + Math.random() * 0.8),
        color,
      })
    }
  }

  private splash(x: number, y: number, c: Palette) {
    this.burst(x, y, 0.05, 22, lighter(c['pg-wave'], 0.35), 2.6, 0.13)
    for (const delay of [0, 160, 340]) {
      this.dots.push({
        x,
        y,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: -delay,
        span: 900,
        size: 1.5,
        color: lighter(c['pg-wave'], 0.3),
        ring: true,
      })
    }
  }

  draw(ctx: CanvasRenderingContext2D, size: StageSize, f: Frame) {
    const { view, t, colors: c } = f
    const key = `${view.game}-${view.set}-${view.round}`
    if (key !== this.key) {
      this.key = key
      this.fired = { hits: 0, falls: 0, eats: 0 }
      if (view.round === 0) {
        this.dots = []
        this.pops = []
        this.face = []
      }
    }
    this.enter(f)
    this.look(view, size, f.dt)
    this.sea(ctx, size, f)

    const poses = this.poses(f)
    this.drift(poses, size, f)
    this.replayEvents(f, poses)

    // 冰塊從遠到近畫；在水裡的企鵝夾在中間，才會被前面的冰擋住
    const wet = poses.filter((p) => p.z < ICE - 0.02 || p.swim).sort((a, b) => a.y - b.y)
    const dry = poses.filter((p) => !wet.includes(p)).sort((a, b) => a.y - b.y)
    const tiles = this.tiles(f)
    for (const tile of tiles) this.shade(ctx, tile, c)
    let next = 0
    for (const tile of tiles) {
      while (next < wet.length && wet[next].y < tile.y) this.penguin(ctx, wet[next++], f)
      this.tile(ctx, tile, f)
    }
    while (next < wet.length) this.penguin(ctx, wet[next++], f)

    const lead = view.stage === 'slide' && view.replay ? view.replay.leadMs : 0
    if (view.stage === 'aim' && f.aim && view.you !== null) this.arrow(ctx, view.you, f.aim, 1, true, f)
    if (lead && t < lead + 260) {
      const grow = clamp(t / 260, 0, 1)
      ctx.globalAlpha = clamp((lead + 260 - t) / 260, 0, 1)
      view.replay!.aims.forEach((aim, seat) => aim && this.arrow(ctx, seat, aim, grow, false, f))
      ctx.globalAlpha = 1
    }
    this.fishes(ctx, f)
    for (const p of dry) this.penguin(ctx, p, f)
    for (const p of poses) this.tag(ctx, p, f)
    this.sparkle(ctx, f)
  }

  /** 飛太遠掉進水裡的，慢慢漂回畫面裡，身體和名牌才不會被邊邊切掉 */
  private drift(poses: Pose[], { w, h }: StageSize, { names, dt }: Frame) {
    const { s, tilt } = this.cam
    const px = clamp(s * 0.52, 10, 14)
    for (const p of poses) {
      const k = (this.back[p.seat] = p.swim ? Math.min(1, (this.back[p.seat] ?? 0) + dt / 900) : 0)
      if (k === 0) continue
      const r = radius(p.fat) * s
      const [x, y] = this.at(p.x, p.y)
      const side = Math.max(r * 1.5, (Math.min(names[p.seat].length, 7) / 2 + 0.8) * px)
      const ease = k * k * (3 - 2 * k)
      p.x += ((clamp(x, side, w - side) - x) * ease) / s
      p.y += ((clamp(y, r * 2.6, h - r * 0.62 - px * 1.9) - y) * ease) / (s * tilt)
    }
  }

  /** 進到新階段時的音效 */
  private enter(f: Frame) {
    const { view, t } = f
    const key = `${view.game}-${view.set}-${view.round}-${view.stage}`
    if (key === this.entered) return
    this.entered = key
    // 重連進來的人不補播前面的
    if (t > 700) return
    if (view.stage === 'aim' && view.tiles.some((h) => h[2])) f.play('crack')
    else if (view.stage === 'sink') {
      if (view.sinking.length > 0) f.play('crack')
      for (const s of view.sunk) {
        const { x, y } = view.seats[s]
        this.splash(x, y, f.colors)
        f.play('splash')
      }
    } else if (view.stage === 'end' || view.stage === 'setEnd') {
      const won = view.stage === 'end' ? view.winners[0] : view.setWinner
      f.play(view.you === null || won === view.you ? 'win' : 'lose')
    }
  }

  // ---- 大海 ----

  private sea(ctx: CanvasRenderingContext2D, { w, h }: StageSize, { now, colors: c }: Frame) {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, darker(c['pg-sea'], 0.1))
    g.addColorStop(1, lighter(c['pg-sea'], 0.08))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    ctx.lineCap = 'round'
    ctx.lineWidth = 2
    const calm = calmMotion() ? 0 : 1
    for (let i = 0; i < 34; i++) {
      const [a, b] = [hash(i, 1), hash(i, 2)]
      const y = b * h
      const len = 12 + a * 20
      const x = ((a * w * 3 + now * 0.006 * (0.5 + b) * calm) % (w + 80)) - 40
      ctx.strokeStyle = fade(c['pg-wave'], 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(now / 900 + i) * calm))
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + len / 2, y - 4, x + len, y)
      ctx.stroke()
    }
  }

  // ---- 冰 ----

  private tiles({ view, t, now }: Frame) {
    const out: { q: number; r: number; x: number; y: number; z: number; alpha: number; crack: number; h: number }[] = []
    const calm = calmMotion()
    const add = (q: number, r: number, cracked: boolean, sinking: boolean) => {
      const [x, y] = center(q, r)
      const h = hash(q, r)
      let z = calm ? 0 : 0.03 * Math.sin(now / 850 + h * TAU)
      let alpha = 1
      if (view.stage === 'ready') {
        // 新的一盤：冰塊從海裡一圈一圈浮上來
        const k = clamp((t - 90 * Math.hypot(x, y) * 0.6) / 480, 0, 1)
        z -= (1 - k) ** 2 * 1.3
        alpha = k
      }
      if (sinking) {
        const k = clamp(t / 900 - h * 0.2, 0, 1)
        z -= k * k * 1.6
        alpha = 1 - clamp((t - 520) / 500, 0, 1)
      } else if (cracked && !calm) z += 0.025 * Math.sin(now / 60 + h * 9)
      const crack = cracked || sinking ? (view.stage === 'aim' ? clamp(t / 420, 0.15, 1) : 1) : 0
      if (alpha > 0.01) out.push({ q, r, x, y, z, alpha, crack, h })
    }
    for (const [q, r, cracked] of view.tiles) add(q, r, cracked === 1, false)
    if (view.stage === 'sink') for (const [q, r] of view.sinking) add(q, r, true, true)
    return out.sort((a, b) => a.y - b.y || a.x - b.x)
  }

  private corners(x: number, y: number, z: number, size = 1) {
    return Array.from({ length: 6 }, (_, i) => {
      const a = (Math.PI / 180) * (60 * i - 30)
      return this.at(x + Math.cos(a) * size, y + Math.sin(a) * size, z)
    })
  }

  private poly(ctx: CanvasRenderingContext2D, points: [number, number][]) {
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(x, y)
    ctx.closePath()
  }

  /** 冰塊在水裡的影子 */
  private shade(ctx: CanvasRenderingContext2D, tile: { x: number; y: number; alpha: number }, c: Palette) {
    this.poly(ctx, this.corners(tile.x, tile.y, -0.42, 1.03))
    ctx.fillStyle = darker(c['pg-sea'], 0.2, 0.5 * tile.alpha)
    ctx.fill()
  }

  private tile(
    ctx: CanvasRenderingContext2D,
    { x, y, z, alpha, crack, h }: { x: number; y: number; z: number; alpha: number; crack: number; h: number },
    { colors: c }: Frame,
  ) {
    const top = this.corners(x, y, ICE + z)
    const low = this.corners(x, y, z - 0.05)
    ctx.globalAlpha = alpha
    // 看得到的側面只有下面兩邊
    for (const [i, dark] of [
      [1, 0.12],
      [2, 0],
    ] as const) {
      this.poly(ctx, [top[i], top[i + 1], low[i + 1], low[i]])
      ctx.fillStyle = darker(c['pg-ice-side'], dark)
      ctx.fill()
    }
    this.poly(ctx, top)
    const face = mix(c['pg-ice'], c['pg-ice-side'], 0.04 + h * 0.2)
    ctx.fillStyle = crack > 0 ? mix(face, c['pg-crack'], 0.2 * crack) : face
    ctx.fill()
    ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(1, this.cam.s * 0.035)
    ctx.strokeStyle = fade(c['pg-ice-side'], 0.75)
    ctx.stroke()
    if (crack > 0) {
      ctx.strokeStyle = c['pg-crack']
      ctx.lineWidth = Math.max(1.4, this.cam.s * 0.06)
      ctx.beginPath()
      for (let i = 0; i < 3; i++) {
        const a = h * TAU + (i * TAU) / 3
        ctx.moveTo(...this.at(x + 0.08 * Math.cos(a + 1), y + 0.08 * Math.sin(a + 1), ICE + z))
        ctx.lineTo(...this.at(x + 0.42 * crack * Math.cos(a + 0.35), y + 0.42 * crack * Math.sin(a + 0.35), ICE + z))
        ctx.lineTo(...this.at(x + 0.84 * crack * Math.cos(a), y + 0.84 * crack * Math.sin(a), ICE + z))
      }
      ctx.stroke()
    } else if (h > 0.62) {
      // 幾塊有反光，才不會整片一樣
      ctx.strokeStyle = fade(lighter(c['pg-ice'], 0.8), 0.9)
      ctx.lineWidth = Math.max(1, this.cam.s * 0.05)
      ctx.beginPath()
      ctx.moveTo(...this.at(x - 0.45, y - 0.1, ICE + z))
      ctx.lineTo(...this.at(x - 0.15, y - 0.4, ICE + z))
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  private fishes(ctx: CanvasRenderingContext2D, { view, t, now, colors: c }: Frame) {
    const r = view.stage === 'slide' ? view.replay : null
    const eaten = new Set(r?.eats.filter((e) => t - r.leadMs >= e[0]).map((e) => e[2]))
    ;(r?.fish ?? view.fish).forEach((h, i) => {
      if (!h || eaten.has(i)) return
      const [x, y] = center(h[0], h[1])
      const [px, py] = this.at(x, y, ICE + 0.12)
      const u = this.cam.s * 0.42
      ctx.save()
      ctx.translate(px, py)
      ctx.fillStyle = fade(c['pg-body'], 0.18)
      ctx.beginPath()
      ctx.ellipse(0, u * 0.42, u * 0.9, u * 0.26, 0, 0, TAU)
      ctx.fill()
      if (!calmMotion()) ctx.translate(0, -Math.abs(Math.sin(now / 320 + i)) * u * 0.35)
      ctx.rotate(-0.35)
      const body = c['td-p5']
      ctx.fillStyle = darker(body, 0.12)
      ctx.beginPath()
      ctx.moveTo(-u * 0.55, 0)
      ctx.lineTo(-u * 1.1, -u * 0.42)
      ctx.lineTo(-u * 0.98, u * 0.42)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = body
      ctx.beginPath()
      ctx.ellipse(0, 0, u * 0.82, u * 0.44, 0, 0, TAU)
      ctx.fill()
      ctx.fillStyle = lighter(body, 0.5)
      ctx.beginPath()
      ctx.ellipse(u * 0.05, u * 0.16, u * 0.6, u * 0.2, 0, 0, TAU)
      ctx.fill()
      ctx.fillStyle = c['pg-body']
      ctx.beginPath()
      ctx.arc(u * 0.48, -u * 0.1, u * 0.09, 0, TAU)
      ctx.fill()
      ctx.restore()
    })
  }

  // ---- 企鵝 ----

  private poses(f: Frame): Pose[] {
    const { view, t, now } = f
    const r = view.stage === 'slide' ? view.replay : null
    const rt = r ? t - r.leadMs : 0
    return view.seats.map((s, seat) => {
      const pose: Pose = {
        seat,
        x: s.x,
        y: s.y,
        z: ICE,
        fat: s.fat,
        face: this.face[seat] ?? Math.PI / 2,
        speed: 0,
        swim: !s.alive,
        tumble: 0,
        squash: 0,
      }
      if (r) {
        const at = clamp(rt / r.frameMs, 0, r.frames.length - 1)
        const i = Math.min(Math.floor(at), r.frames.length - 2)
        const k = at - i
        const [a, b] = [r.frames[Math.max(0, i)], r.frames[Math.max(0, i) + 1] ?? r.frames[0]]
        const [ax, ay, bx, by] = [a[seat * 2], a[seat * 2 + 1], b[seat * 2], b[seat * 2 + 1]]
        pose.x = lerp(ax, bx, k)
        pose.y = lerp(ay, by, k)
        if (rt > 0 && at < r.frames.length - 1) {
          pose.speed = (Math.hypot(bx - ax, by - ay) / r.frameMs) * 1000
          if (pose.speed > 0.6) this.face[seat] = pose.face = Math.atan2(by - ay, bx - ax)
        } else if (rt <= 0) {
          const aim = r.aims[seat]
          if (aim && aim.power > 0.02) this.face[seat] = pose.face = aim.angle
          pose.squash = aim && s.alive ? 0.1 * clamp(t / r.leadMs, 0, 1) : 0
        }
        pose.fat = Math.min(2, r.fat[seat] + r.eats.filter((e) => e[1] === seat && rt >= e[0]).length)
        const fall = r.falls.find((e) => e[1] === seat)
        // 之前就在海裡的不在 falls 裡
        pose.swim = fall ? rt >= fall[0] + DROP : !s.alive
        if (fall && rt >= fall[0] && !pose.swim) {
          const k2 = (rt - fall[0]) / DROP
          pose.z = ICE - (ICE + 0.7) * k2 * k2
          pose.tumble = k2
        }
      } else if (view.stage === 'aim' && seat === view.you && f.aim && f.aim.power > 0.02) {
        this.face[seat] = pose.face = f.aim.angle
      } else if (view.stage === 'ready') {
        const k = clamp((t - 1050 - seat * 70) / 420, 0, 1)
        pose.z = ICE + (1 - k * k) * 9
        pose.squash = k === 1 ? 0.28 * Math.exp(-(t - 1470 - seat * 70) / 110) : 0
        if (k === 1 && t - 1470 - seat * 70 < 40 && t < 1470 + seat * 70 + 40) f.play('land')
      } else if (view.stage === 'sink' && view.sunk.includes(seat)) {
        const k = clamp((t - 120) / 520, 0, 1)
        pose.swim = k === 1
        pose.z = ICE - ICE * k * k
      }
      if ((view.stage === 'end' || view.stage === 'setEnd') && s.alive) {
        // 贏的人踏四股
        const beat = Math.abs(Math.sin(now / 230))
        pose.z += beat * 0.55
        pose.squash = (1 - beat) * 0.14
        pose.face = Math.PI / 2
      }
      return pose
    })
  }

  private penguin(ctx: CanvasRenderingContext2D, p: Pose, { view, now, colors: c }: Frame) {
    const { s: scale } = this.cam
    const r = radius(p.fat) * scale
    const color = c[SEAT_COLORS[p.seat % 8]]
    const calm = calmMotion()
    const bob = p.swim && !calm ? Math.sin(now / 420 + p.seat) * 0.07 : 0
    const [px, py] = this.at(p.x, p.y, p.swim ? bob : p.z)
    ctx.save()
    if (!view.seats[p.seat].online) ctx.globalAlpha = 0.65
    if (!p.swim && p.z >= ICE - 0.02) {
      const [sx, sy] = this.at(p.x, p.y, ICE)
      const k = clamp(1 - (p.z - ICE) / 9, 0.25, 1)
      ctx.fillStyle = fade(c['pg-body'], 0.22 * k)
      ctx.beginPath()
      ctx.ellipse(sx, sy + r * 0.05, r * 1.05 * k, r * 0.62 * this.cam.tilt * 1.2 * k, 0, 0, TAU)
      ctx.fill()
      if (p.seat === view.you && view.stage !== 'end') {
        ctx.strokeStyle = color
        ctx.lineWidth = Math.max(2, r * 0.13)
        ctx.beginPath()
        ctx.ellipse(sx, sy + r * 0.05, r * 1.25, r * 1.25 * this.cam.tilt, 0, 0, TAU)
        ctx.stroke()
      }
    }
    ctx.translate(px, py)
    if (p.swim) {
      this.floatRing(ctx, r, color, c, false)
      ctx.beginPath()
      ctx.rect(-r * 3, -r * 5, r * 6, r * 5)
      ctx.clip()
      ctx.translate(0, r * 0.95)
    }
    const lean = clamp(Math.cos(p.face) * p.speed * 0.045, -0.42, 0.42)
    ctx.rotate(lean + p.tumble * 2.4 * (Math.cos(p.face) < 0 ? -1 : 1))
    ctx.scale(1 + p.squash, 1 - p.squash)
    this.body(ctx, r, color, p, c, now)
    ctx.restore()
    if (p.swim) {
      ctx.save()
      ctx.translate(px, py)
      this.floatRing(ctx, r, color, c, true)
      ctx.restore()
    }
  }

  /** 掉進海裡的套著游泳圈；分前後兩半畫，身體夾在中間 */
  private floatRing(ctx: CanvasRenderingContext2D, r: number, color: string, c: Palette, front: boolean) {
    ctx.lineCap = 'butt'
    ctx.lineWidth = r * 0.44
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 16 + (front ? 0 : Math.PI)
      ctx.strokeStyle = i % 2 ? c['pg-belly'] : color
      ctx.beginPath()
      ctx.ellipse(0, -r * 0.05, r * 1.22, r * 0.6, 0, a, a + TAU / 16 + 0.02)
      ctx.stroke()
    }
  }

  /** 原點在腳底中間，`r` 是身體半徑（像素） */
  private body(ctx: CanvasRenderingContext2D, r: number, color: string, p: Pose, c: Palette, now: number) {
    const [fx, fy] = [Math.cos(p.face), Math.sin(p.face)]
    const back = fy < -0.5
    const wide = 1 + p.fat * 0.09
    const dark = mix(c['pg-body'], color, 0.12)
    const oval = (x: number, y: number, rx: number, ry: number, fill: string, turn = 0) => {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.ellipse(x * r, y * r, rx * r, ry * r, turn, 0, TAU)
      ctx.fill()
    }
    const run = p.speed > 0.5 ? 0 : Math.sin(now / 300 + p.seat * 2) * 0.02
    // 腳
    oval(-0.4 + fx * 0.1, -0.08, 0.32, 0.17, c['pg-beak'])
    oval(0.4 + fx * 0.1, -0.08, 0.32, 0.17, c['pg-beak'])
    // 翅膀：滑起來往後張開
    const flap = p.speed > 1 || p.tumble > 0 ? 0.9 + Math.sin(now / 45) * 0.2 : 0.28 + run * 3
    oval(-0.98 * wide, -1.25, 0.22, 0.62, darker(dark, 0.25), flap)
    oval(0.98 * wide, -1.25, 0.22, 0.62, darker(dark, 0.25), -flap)
    // 身體和頭
    oval(0, -1.12, 0.98 * wide, 1.1, dark)
    oval(fx * 0.06, -2.05, 0.74, 0.7, dark)
    if (!back) {
      oval(fx * 0.16, -0.98, 0.7 * wide, 0.86, c['pg-belly'])
      oval(-0.27 + fx * 0.24, -2.02, 0.31, 0.36, c['pg-belly'])
      oval(0.27 + fx * 0.24, -2.02, 0.31, 0.36, c['pg-belly'])
    }
    // 相撲的腰帶（座位顏色）
    ctx.strokeStyle = color
    ctx.lineCap = 'butt'
    ctx.lineWidth = r * 0.34
    ctx.beginPath()
    ctx.ellipse(0, -0.92 * r, 0.93 * wide * r, 0.5 * r, 0, 0.12, Math.PI - 0.12)
    ctx.stroke()
    ctx.fillStyle = darker(color, 0.18)
    const knot = (back ? -fx : fx) * 0.2
    ctx.beginPath()
    ctx.roundRect((knot - 0.2) * r, -0.62 * r, 0.4 * r, (back ? 0.3 : 0.5) * r, 0.08 * r)
    ctx.fill()
    if (!back) {
      const eyes = fx * 0.3
      const look = p.speed > 5.5 || p.tumble > 0
      const blink = !look && (now / 1000 + p.seat * 0.7) % 3.4 < 0.12
      ctx.fillStyle = c['pg-body']
      ctx.strokeStyle = c['pg-body']
      ctx.lineCap = 'round'
      ctx.lineWidth = r * 0.1
      for (const side of [-1, 1]) {
        const x = (side * 0.25 + eyes) * r
        const y = -2.08 * r
        ctx.beginPath()
        if (look) {
          // 衝太快：眼睛瞇成 > <
          ctx.moveTo(x - side * -0.12 * r, y - 0.1 * r)
          ctx.lineTo(x - side * 0.06 * r, y)
          ctx.lineTo(x - side * -0.12 * r, y + 0.1 * r)
          ctx.stroke()
        } else if (blink) {
          ctx.moveTo(x - 0.1 * r, y)
          ctx.lineTo(x + 0.1 * r, y)
          ctx.stroke()
        } else {
          ctx.ellipse(x, y, 0.1 * r, 0.13 * r, 0, 0, TAU)
          ctx.fill()
        }
      }
      oval(eyes * 1.15, -1.83, 0.23, 0.13, c['pg-beak'])
      oval(eyes * 1.15, -1.77, 0.15, 0.07, darker(c['pg-beak'], 0.25))
      oval(-0.46 + eyes, -1.82, 0.12, 0.08, fade(c['toon-blush'], 0.55))
      oval(0.46 + eyes, -1.82, 0.12, 0.08, fade(c['toon-blush'], 0.55))
    }
    // 力士的髮髻
    oval(fx * 0.06, -2.72, 0.24, 0.11, darker(c['pg-body'], 0.35))
    oval(fx * 0.06, -2.84, 0.14, 0.15, darker(c['pg-body'], 0.35))
    oval(fx * 0.06, -2.71, 0.13, 0.05, color)
  }

  /** 名牌；瞄準時鎖定的人打勾 */
  private tag(ctx: CanvasRenderingContext2D, p: Pose, { view, names, colors: c, font }: Frame) {
    if (view.stage === 'ready' && p.z > ICE + 0.4) return
    const color = c[SEAT_COLORS[p.seat % 8]]
    const px = clamp(this.cam.s * 0.52, 10, 14)
    const [x, y] = this.at(p.x, p.y, p.swim ? 0 : ICE)
    ctx.font = `600 ${px}px ${font}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const name = names[p.seat].length > 7 ? `${names[p.seat].slice(0, 6)}…` : names[p.seat]
    const w = ctx.measureText(name).width + px * 0.9
    const cy = y + radius(p.fat) * this.cam.s * 0.62 + px * 0.9
    ctx.globalAlpha = p.swim ? 0.7 : 1
    ctx.fillStyle = darker(color, 0.12)
    ctx.beginPath()
    ctx.roundRect(x - w / 2, cy - px * 0.68, w, px * 1.36, px * 0.68)
    ctx.fill()
    ctx.fillStyle = inkOn(darker(color, 0.12))
    ctx.fillText(name, x, cy + px * 0.05)
    if (view.stage === 'aim' && view.seats[p.seat].locked) {
      const r = px * 0.72
      ctx.fillStyle = c.ok
      ctx.beginPath()
      ctx.arc(x + w / 2 + r * 0.5, cy, r, 0, TAU)
      ctx.fill()
      ctx.strokeStyle = inkOn(c.ok)
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(x + w / 2 + r * 0.12, cy)
      ctx.lineTo(x + w / 2 + r * 0.42, cy + r * 0.32)
      ctx.lineTo(x + w / 2 + r * 0.92, cy - r * 0.34)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  /** 箭頭：指到沒撞到東西時會停下來的地方；自己的會提醒停下來的地方沒有冰 */
  private arrow(
    ctx: CanvasRenderingContext2D,
    seat: number,
    aim: Aim,
    grow: number,
    mine: boolean,
    { view, now, colors: c }: Frame,
  ) {
    const s = view.seats[seat]
    if (aim.power < 0.02) return
    const start = view.replay?.frames[0]
    const [x, y] = view.stage === 'slide' && start ? [start[seat * 2], start[seat * 2 + 1]] : [s.x, s.y]
    const fat = view.replay?.fat[seat] ?? s.fat
    const reach = glide(aim.power, fat) * grow
    const [dx, dy] = [Math.cos(aim.angle), Math.sin(aim.angle)]
    const color = c[SEAT_COLORS[seat % 8]]
    const from = radius(fat) + 0.1
    // 停下來的地方；力道很小時箭頭還是畫一小段，看得出方向
    const end = [x + dx * reach, y + dy * reach] as const
    const tip = Math.max(reach, from + 0.8 * grow)
    const neck = Math.max(from, tip - 0.75)
    const [hq, hr] = hexAt(end[0], end[1])
    const tile = view.tiles.find((h) => h[0] === hq && h[1] === hr)
    const warn = mine && !tile ? c.danger : mine && tile?.[2] ? c.warn : color
    const wide = 0.16 + aim.power * 0.2
    const [nx, ny] = [-dy, dx]
    const pts = (
      [
        [from, wide * 0.5],
        [neck, wide],
        [neck, wide * 2.1],
        [tip, 0],
        [neck, -wide * 2.1],
        [neck, -wide],
        [from, -wide * 0.5],
      ] as const
    ).map(([d, side]) => this.at(x + dx * d + nx * side, y + dy * d + ny * side, ICE + 0.03))
    this.poly(ctx, pts)
    ctx.fillStyle = fade(warn, mine ? 0.85 : 0.75)
    ctx.fill()
    ctx.strokeStyle = fade(c['pg-belly'], 0.9)
    ctx.lineWidth = 1.5
    ctx.stroke()
    if (mine) {
      const [ex, ey] = this.at(end[0], end[1], ICE + 0.03)
      const rr = radius(fat) * this.cam.s * (1 + (calmMotion() ? 0 : 0.06 * Math.sin(now / 160)))
      ctx.setLineDash([5, 4])
      ctx.strokeStyle = warn
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.ellipse(ex, ey, rr, rr * this.cam.tilt, 0, 0, TAU)
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  // ---- 撞擊、落水、吃魚 ----

  private replayEvents(f: Frame, poses: Pose[]) {
    const { view, t, colors: c, play } = f
    const r = view.replay
    if (view.stage !== 'slide' || !r) return
    const rt = t - r.leadMs
    // 晚進來的不補播太久以前的
    const late = (ms: number) => rt - ms > 400
    if (rt >= 0 && rt < 60 && this.fired.hits === 0 && this.entered !== `${this.key}-go`) {
      this.entered = `${this.key}-go`
      play('launch')
    }
    for (; this.fired.hits < r.hits.length && r.hits[this.fired.hits][0] <= rt; this.fired.hits++) {
      const [ms, x, y, power] = r.hits[this.fired.hits]
      if (late(ms)) continue
      this.burst(x, y, ICE + 0.7, 5 + power * 14, lighter(c['td-gold'], Math.random() * 0.5), 1 + power * 2.4)
      this.shake = Math.max(this.shake, power * 13)
      if (power > 0.45) this.pops.push({ x, y, z: ICE + 1.6, text: power > 0.75 ? '碰！！' : '碰！', color: c['td-gold'], life: 0 })
      play(power > 0.4 ? 'slam' : 'bump')
    }
    for (; this.fired.falls < r.falls.length && r.falls[this.fired.falls][0] + DROP <= rt; this.fired.falls++) {
      const [ms, seat] = r.falls[this.fired.falls]
      if (late(ms + DROP)) continue
      this.splash(poses[seat].x, poses[seat].y, c)
      this.pops.push({ x: poses[seat].x, y: poses[seat].y, z: 1.2, text: '撲通！', color: c['pg-belly'], life: 0 })
      play('splash')
    }
    for (; this.fired.eats < r.eats.length && r.eats[this.fired.eats][0] <= rt; this.fired.eats++) {
      const [ms, seat] = r.eats[this.fired.eats]
      if (late(ms)) continue
      this.pops.push({ x: poses[seat].x, y: poses[seat].y, z: ICE + 1.9, text: '變胖了！', color: c['td-p5'], life: 0 })
      play('eat')
    }
    // 滑過去揚起一點冰屑
    for (const p of poses) {
      if (p.speed > 2.5 && p.z >= ICE - 0.02 && !p.swim && Math.random() < f.dt / 45) {
        this.burst(p.x, p.y, ICE, 1, lighter(c['pg-ice'], 0.6), 0.5, 0.07)
      }
    }
  }

  private sparkle(ctx: CanvasRenderingContext2D, { dt, view, colors: c, font }: Frame) {
    if ((view.stage === 'end' || view.stage === 'setEnd') && !calmMotion() && Math.random() < dt / 70) {
      const w = view.stage === 'end' ? view.winners[0] : view.setWinner
      if (w !== null && w !== undefined) {
        const s = view.seats[w]
        this.burst(s.x, s.y, ICE + 2.6, 2, c[SEAT_COLORS[Math.floor(Math.random() * 8)]], 2, 0.1)
      }
    }
    const step = dt / 1000
    for (const d of this.dots) {
      d.life += dt
      if (d.life < 0) continue
      const k = d.life / d.span
      if (d.ring) {
        const [x, y] = this.at(d.x, d.y, 0)
        const rr = d.size * this.cam.s * (0.2 + k)
        ctx.strokeStyle = fade(d.color, clamp(1 - k, 0, 1))
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.ellipse(x, y, rr, rr * this.cam.tilt, 0, 0, TAU)
        ctx.stroke()
        continue
      }
      d.x += d.vx * step
      d.y += d.vy * step
      d.z += d.vz * step
      d.vz -= 9 * step
      if (d.z < 0) d.vz = Math.abs(d.vz) * 0.2
      const [x, y] = this.at(d.x, d.y, Math.max(0, d.z))
      ctx.fillStyle = fade(d.color, clamp(1.4 - k * 1.4, 0, 1))
      ctx.beginPath()
      ctx.arc(x, y, Math.max(1, d.size * this.cam.s), 0, TAU)
      ctx.fill()
    }
    this.dots = this.dots.filter((d) => d.life < d.span)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const p of this.pops) {
      p.life += dt
      const k = p.life / 900
      const size = clamp(this.cam.s * 0.95, 15, 30) * (k < 0.15 ? 0.6 + (k / 0.15) * 0.6 : 1.2 - Math.min(0.2, k * 0.4))
      const [x, y] = this.at(p.x, p.y, p.z + k * 0.9)
      ctx.globalAlpha = clamp(2.4 - k * 2.4, 0, 1)
      ctx.font = `800 ${size}px ${font}`
      ctx.lineWidth = size * 0.22
      ctx.lineJoin = 'round'
      ctx.strokeStyle = c['pg-body']
      ctx.strokeText(p.text, x, y)
      ctx.fillStyle = lighter(p.color, 0.15)
      ctx.fillText(p.text, x, y)
      ctx.globalAlpha = 1
    }
    this.pops = this.pops.filter((p) => p.life < 900)
  }
}
