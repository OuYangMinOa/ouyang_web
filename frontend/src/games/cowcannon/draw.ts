/**
 * 隔山打牛的畫面：會被炸爛的小島、背著大砲的乳牛、砲彈、爆炸和漲潮，全部畫在一張 2D 畫布上。
 *
 * 世界座標和伺服器一樣（x 往右、y 往上），`cam` 決定看哪一段：畫布夠寬就整座島都看得到，手機上只看一段，
 * 上面會多一條小地圖（拖它可以看別的地方）。播放時照 view.replay 的時間走，爆炸的時候自己挖一份地面。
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
import { carve, COL, COLS, COW_H, heap, height, preview, walkTo, WIDTH } from './physics'
import { itemIcon, itemName, MILK, MOUND, WARP, WEAPONS, type CowView, type Plan } from './types'

export const COLORS = [
  ...SEAT_COLORS,
  'toon-white',
  'toon-ink',
  'cw-pink',
  'cw-horn',
  'cw-smoke',
  'wb-crate',
  'wb-crate-edge',
  'cw-sky',
  'cw-sky-low',
  'cw-hill',
  'cw-grass',
  'cw-dirt',
  'cw-deep',
  'cw-water',
  'cw-cow',
  'cw-spot',
  'danger',
  'ok',
  'td-gold',
  'surface',
  'text-h',
  'accent',
] as const
export type Palette = Record<(typeof COLORS)[number], string>

export type Sound =
  | 'lock'
  | 'shot'
  | 'boom'
  | 'bigboom'
  | 'thud'
  | 'splash'
  | 'moo'
  | 'heal'
  | 'pick'
  | 'warp'
  | 'tide'
  | 'win'
  | 'lose'

export type Frame = {
  view: CowView
  /** 這個階段過了幾毫秒 */
  t: number
  now: number
  dt: number
  /** 自己正在計畫的這一砲 */
  plan: Plan | null
  names: string[]
  colors: Palette
  font: string
  play: (sound: Sound) => void
}

const TAU = Math.PI * 2
const FLOOR = -26
/** 爆炸的火光多久 */
const FLASH = 420

type Dot = {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  span: number
  size: number
  color: string
  /** 煙：往上飄、越來越大 */
  smoke?: boolean
}
type Pop = { x: number; y: number; text: string; color: string; life: number; big?: boolean }
type Flash = { x: number; y: number; r: number; life: number }
type Box = { x: number; y: number; w: number; h: number }

type CowPose = {
  seat: number
  x: number
  y: number
  /** 砲管角度 */
  angle: number
  hp: number
  alive: boolean
  /** 在空中翻滾 */
  spin: number
  moving: boolean
  chute: boolean
  hop: number
}

const hash = (a: number) => {
  const v = Math.sin(a * 127.1 + 3.7) * 43758.5453
  return v - Math.floor(v)
}

export class Scene {
  /** 看的範圍：中心 x、最下面的 y、寬度 */
  private cam = { x: WIDTH / 2, low: FLOOR, span: 0 }
  private size: StageSize = { w: 1, h: 1 }
  private ground: number[] = []
  private from: number[] | null = null
  private bare = new Uint8Array(COLS)
  private water = 0
  private dots: Dot[] = []
  private pops: Pop[] = []
  private flashes: Flash[] = []
  private shake = 0
  private key = ''
  private game = 0
  private done = { shells: 0, blasts: 0, hurts: 0, deaths: 0, picks: 0, gone: new Set<number>() }
  private entered = ''
  private angles: number[] = []
  /** 上一回合自己打出去的軌跡 */
  private trace: number[] = []
  private pan: number | null = null
  private mini: Box | null = null

  // ---- 鏡頭 ----

  private get scale() {
    return this.size.w / this.cam.span
  }

  private at(x: number, y: number): [number, number] {
    const s = this.scale
    return [this.size.w / 2 + (x - this.cam.x) * s, this.size.h - (y - this.cam.low) * s]
  }

  /** 在小地圖上按的話，鏡頭移過去並回傳 true */
  panTo(px: number, py: number, force = false): boolean {
    const m = this.mini
    if (!m || (!force && (px < m.x || px > m.x + m.w || py < m.y || py > m.y + m.h + 8))) return false
    this.pan = clamp(((px - m.x) / m.w) * WIDTH, 0, WIDTH)
    return true
  }

  /** 畫面上的點 → 從自己的牛看過去的角度 */
  angleTo(px: number, py: number, seat: number, view: CowView, plan: Plan): number {
    const x = walkTo(view.ground, view.water, view.seats[seat].x, plan.walk)
    const [cx, cy] = this.at(x, height(view.ground, x) + COW_H)
    return this.angleOf(px - cx, py - cy)
  }

  /** 拖的方向 → 砲管角度（不能朝下） */
  angleOf(dx: number, dy: number): number {
    const a = (Math.atan2(-dy, dx) * 180) / Math.PI
    return a >= 0 ? a : a > -90 ? 0 : 180
  }

  private look(f: Frame, poses: CowPose[]) {
    const { view, t, dt } = f
    const { w, h } = this.size
    const near = clamp(w / 0.44, 760, WIDTH)
    let [x, span, y] = [WIDTH / 2, near, 0]
    const me = view.you === null ? null : poses[view.you]
    const r = view.replay
    if (view.stage === 'drop' || view.stage === 'end') span = view.stage === 'drop' ? WIDTH : near
    if (near < WIDTH) {
      x = this.pan ?? me?.x ?? WIDTH / 2
      if (view.stage === 'end' && view.winners.length > 0) x = poses[view.winners[0]].x
      if (view.stage === 'fire' && r) {
        this.pan = null
        // 自己的砲彈還在飛就跟著它，其他時候把正在發生的事都框進來
        const active = r.shells.flatMap((s) => {
          const end = s.at + (s.path.length / 2 - 1) * r.frameMs
          if (t < s.at || t > end + 800) return []
          const i = clamp(Math.floor((t - s.at) / r.frameMs), 0, s.path.length / 2 - 1)
          return [{ seat: s.seat, x: s.path[i * 2], y: s.path[i * 2 + 1] }]
        })
        const mine = active.filter((s) => s.seat === view.you)
        const seen = mine.length > 0 ? mine : active
        if (seen.length > 0) {
          const xs = seen.map((s) => clamp(s.x, 0, WIDTH))
          const [a, b] = [Math.min(...xs), Math.max(...xs)]
          x = (a + b) / 2
          span = clamp(b - a + 420, near, WIDTH)
          y = Math.max(...seen.map((s) => s.y))
        }
      }
    }
    const tall = (span * h) / w
    const low = clamp(y - tall * 0.72, FLOOR, 700)
    const k = this.cam.span === 0 ? 1 : 1 - Math.exp(-dt / (view.stage === 'fire' ? 230 : 160))
    this.cam.span = lerp(this.cam.span || span, span, k)
    this.cam.x = lerp(this.cam.x, clamp(x, this.cam.span / 2, WIDTH - this.cam.span / 2), k)
    this.cam.low = lerp(this.cam.low, low, k)
  }

  // ---- 狀態 ----

  private sync(f: Frame) {
    const { view } = f
    if (view.game !== this.game) {
      this.game = view.game
      this.bare = new Uint8Array(COLS)
      this.ground = []
      this.water = view.water
      this.trace = []
      this.pan = null
      this.angles = []
    }
    const key = `${view.game}-${view.round}-${view.stage}`
    if (key !== this.key) {
      this.key = key
      this.done = { shells: 0, blasts: 0, hurts: 0, deaths: 0, picks: 0, gone: new Set() }
    }
    if (this.from !== view.ground) {
      this.from = view.ground
      // 和上次不一樣的地方是炸過的，草皮不見了
      if (this.ground.length === view.ground.length) {
        for (let i = 0; i < COLS; i++) if (Math.abs(this.ground[i] - view.ground[i]) > 1) this.bare[i] = 1
      }
      this.ground = [...view.ground]
      if (view.stage === 'fire') this.done.blasts = 0
    }
    this.water = lerp(this.water, view.water, 1 - Math.exp(-f.dt / 700))
  }

  private poses(f: Frame): CowPose[] {
    const { view, t, now, plan } = f
    const r = view.stage === 'fire' ? view.replay : null
    return view.seats.map((s, seat) => {
      const facing = s.x < WIDTH / 2 ? 55 : 125
      const pose: CowPose = {
        seat,
        x: s.x,
        y: s.y,
        angle: this.angles[seat] ?? facing,
        hp: s.hp,
        alive: s.alive,
        spin: 0,
        moving: false,
        chute: false,
        hop: 0,
      }
      if (r) {
        const at = clamp(t / r.frameMs, 0, r.cows.length - 1)
        const i = Math.min(Math.floor(at), r.cows.length - 2)
        const [a, b] = [r.cows[Math.max(0, i)], r.cows[Math.max(0, i) + 1] ?? r.cows[0]]
        const k = at - Math.max(0, i)
        const [ax, ay, bx, by] = [a[seat * 2], a[seat * 2 + 1], b[seat * 2], b[seat * 2 + 1]]
        // 瞬間移動不要滑過去
        const jump = Math.abs(bx - ax) > 60
        pose.x = jump ? (k < 0.5 ? ax : bx) : lerp(ax, bx, k)
        pose.y = jump ? (k < 0.5 ? ay : by) : lerp(ay, by, k)
        pose.moving = Math.abs(bx - ax) > 0.5 && t < 1200
        const aim = r.plans[seat]
        if (aim) this.angles[seat] = pose.angle = lerp(pose.angle, aim.angle, clamp(t / 600, 0, 1))
        for (const [ms, who, , left] of r.hurts) if (who === seat && ms <= t) pose.hp = left
        if (r.deaths.some((d) => d[1] === seat && d[0] <= t)) pose.alive = false
        const air = pose.y - height(this.ground, pose.x)
        if (air > 5 && !pose.moving) pose.spin = (now / 130) * (bx >= ax ? 1 : -1)
      } else if (view.stage === 'drop') {
        const k = clamp((t - 200 - seat * 90) / 1500, 0, 1)
        pose.chute = k < 1
        pose.y = s.y + (1 - k) * 760
      } else if (view.stage === 'plan' && seat === view.you && plan) {
        this.angles[seat] = pose.angle = plan.angle
      } else if (view.stage === 'end' && view.winners.includes(seat) && s.alive && !calmMotion()) {
        pose.hop = Math.abs(Math.sin(now / 190 + seat)) * 16
      }
      return pose
    })
  }

  draw(ctx: CanvasRenderingContext2D, size: StageSize, f: Frame) {
    this.size = size
    this.sync(f)
    const poses = this.poses(f)
    this.look(f, poses)
    this.events(f, poses)
    this.sky(ctx, f)
    ctx.save()
    if (this.shake > 0.3 && !calmMotion()) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake)
    }
    this.shake *= Math.exp(-f.dt / 110)
    this.sea(ctx, f, 0.9, 10)
    this.land(ctx, f)
    this.crates(ctx, f)
    if (f.view.stage === 'plan') this.aim(ctx, f)
    for (const p of poses) if (p.alive) this.cow(ctx, p, f)
    this.shells(ctx, f)
    this.effects(ctx, f)
    this.sea(ctx, f, 0.62, 0)
    for (const p of poses) if (p.alive) this.badge(ctx, p, f)
    this.texts(ctx, f)
    ctx.restore()
    this.map(ctx, f, poses)
  }

  // ---- 背景 ----

  private sky(ctx: CanvasRenderingContext2D, { view, now, colors: c }: Frame) {
    const { w, h } = this.size
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, c['cw-sky'])
    g.addColorStop(1, c['cw-sky-low'])
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    const s = this.scale
    // 雲跟著風飄
    const drift = calmMotion() ? 0 : now * 0.004 * (view.wind || 0.6)
    ctx.fillStyle = fade(lighter(c['cw-sky-low'], 0.35), 0.75)
    for (let i = 0; i < 7; i++) {
      const [a, b] = [hash(i), hash(i + 50)]
      const wide = 60 + a * 60
      const x = ((((a * 1700 + drift * (0.5 + b) - this.cam.x * 0.25) % 1900) + 1900) % 1900) * s - wide
      const y = h * (0.07 + b * 0.36)
      ctx.beginPath()
      ctx.ellipse(x, y, wide * 0.5, 11 + a * 7, 0, 0, TAU)
      ctx.ellipse(x + wide * 0.32, y + 4, wide * 0.36, 9 + a * 5, 0, 0, TAU)
      ctx.ellipse(x - wide * 0.32, y + 5, wide * 0.32, 8 + a * 4, 0, 0, TAU)
      ctx.fill()
    }
    // 遠山
    for (const [k, tall, tint] of [
      [0.3, 250, 0.35],
      [0.5, 180, 0],
    ] as const) {
      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let px = 0; px <= w + 8; px += 8) {
        const wx = (px - w / 2) / s + this.cam.x * k + k * 900
        const y = tall + 46 * Math.sin(wx / 210) + 24 * Math.sin(wx / 83 + 2)
        ctx.lineTo(px, this.at(0, y + 40)[1])
      }
      ctx.lineTo(w, h)
      ctx.closePath()
      ctx.fillStyle = mix(c['cw-hill'], c['cw-sky-low'], 0.35 + tint)
      ctx.fill()
    }
  }

  private sea(ctx: CanvasRenderingContext2D, { now, colors: c }: Frame, alpha: number, lift: number) {
    const { w, h } = this.size
    const s = this.scale
    const top = this.at(0, this.water + lift)[1]
    if (top > h) return
    const calm = calmMotion() ? 0 : 1
    ctx.beginPath()
    ctx.moveTo(0, h + 20)
    for (let px = 0; px <= w + 6; px += 6) {
      const wx = px / s + this.cam.x
      ctx.lineTo(px, top + (2.2 * Math.sin(wx / 26 + (now / 620) * calm + lift) + 1.4 * Math.sin(wx / 11 - (now / 800) * calm)) * clamp(s, 0.4, 1))
    }
    ctx.lineTo(w, h + 20)
    ctx.closePath()
    ctx.fillStyle = lift > 0 ? darker(c['cw-water'], 0.12, alpha) : fade(c['cw-water'], alpha)
    ctx.fill()
    if (lift === 0) {
      ctx.strokeStyle = lighter(c['cw-water'], 0.45, 0.8)
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
  }

  private land(ctx: CanvasRenderingContext2D, { colors: c }: Frame) {
    const { w, h } = this.size
    const s = this.scale
    const g = this.ground
    const first = clamp(Math.floor((this.cam.x - this.cam.span / 2) / COL) - 1, 0, COLS - 1)
    const last = clamp(Math.ceil((this.cam.x + this.cam.span / 2) / COL) + 1, 0, COLS - 1)
    ctx.beginPath()
    ctx.moveTo(...this.at(first * COL, FLOOR - 20))
    for (let i = first; i <= last; i++) ctx.lineTo(...this.at(i * COL, g[i]))
    ctx.lineTo(...this.at(last * COL, FLOOR - 20))
    ctx.closePath()
    const [, top] = this.at(0, 420)
    const [, low] = this.at(0, 0)
    const soil = ctx.createLinearGradient(0, top, 0, low)
    soil.addColorStop(0, c['cw-dirt'])
    soil.addColorStop(1, c['cw-deep'])
    ctx.fillStyle = soil
    ctx.fill()
    // 土裡的小石頭：位置固定，露出地面就不畫
    ctx.save()
    ctx.clip()
    for (let i = 0; i < 130; i++) {
      const [x, y] = [hash(i * 3) * WIDTH, hash(i * 3 + 1) * 460]
      if (y > height(g, x) - 14) continue
      const [px, py] = this.at(x, y)
      if (px < -10 || px > w + 10 || py > h + 10) continue
      ctx.fillStyle = i % 3 ? darker(c['cw-deep'], 0.18, 0.5) : lighter(c['cw-dirt'], 0.2, 0.5)
      ctx.beginPath()
      ctx.ellipse(px, py, (4 + hash(i) * 6) * s, (2.5 + hash(i) * 3) * s, hash(i + 9) * 3, 0, TAU)
      ctx.fill()
    }
    ctx.restore()
    // 草皮：沒炸過的地方才有
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    for (const [wide, color, down] of [
      [15, darker(c['cw-grass'], 0.22), 4],
      [9, c['cw-grass'], 0],
    ] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = Math.max(2, wide * s)
      ctx.beginPath()
      let on = false
      for (let i = first; i <= last; i++) {
        if (this.bare[i] || g[i] < this.water - 3) {
          on = false
          continue
        }
        const p = this.at(i * COL, g[i] - down)
        if (on) ctx.lineTo(...p)
        else ctx.moveTo(...p)
        on = true
      }
      ctx.stroke()
    }
    ctx.strokeStyle = lighter(c['cw-grass'], 0.22)
    ctx.lineWidth = Math.max(1, 2 * s)
    ctx.beginPath()
    for (let i = first; i <= last; i += 3) {
      if (this.bare[i] || g[i] < this.water) continue
      const [px, py] = this.at(i * COL, g[i] + 3)
      ctx.moveTo(px, py)
      ctx.lineTo(px + (hash(i) - 0.5) * 6 * s, py - (4 + hash(i + 7) * 7) * s)
    }
    ctx.stroke()
    // 炸過的邊緣描一道深色，看得出洞的形狀
    ctx.strokeStyle = darker(c['cw-deep'], 0.25, 0.75)
    ctx.lineWidth = Math.max(1.5, 3 * s)
    ctx.beginPath()
    let on = false
    for (let i = first; i <= last; i++) {
      if (!this.bare[i] || g[i] < 1) {
        on = false
        continue
      }
      const p = this.at(i * COL, g[i])
      if (on) ctx.lineTo(...p)
      else ctx.moveTo(...p)
      on = true
    }
    ctx.stroke()
  }

  // ---- 補給箱、砲彈 ----

  private emoji(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, turn = 0) {
    ctx.save()
    ctx.translate(x, y)
    if (turn) ctx.rotate(turn)
    ctx.font = `${px}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // 彩色 emoji 不吃顏色，只是要不透明
    ctx.fillStyle = 'black'
    ctx.fillText(text, 0, px * 0.06)
    ctx.restore()
  }

  private crates(ctx: CanvasRenderingContext2D, { view, t, colors: c, now }: Frame) {
    const taken = new Set(view.replay?.picks.filter((p) => p[0] <= t).map((p) => p[2]))
    const s = this.scale
    const newest = Math.max(0, ...view.crates.map((b) => b.id))
    for (const b of view.crates) {
      if (taken.has(b.id)) continue
      const u = Math.max(26 * s, 13)
      let y = Math.max(b.y, height(this.ground, b.x))
      if (view.stage === 'fire') y = height(this.ground, b.x)
      let fall = 0
      // 新的那箱從天上飄下來
      if (view.stage === 'plan' && b.id === newest && t < 1900) fall = (1 - t / 1900) * 620
      const [x, py] = this.at(b.x, y + fall)
      if (fall > 0) {
        ctx.save()
        ctx.translate(x, py)
        ctx.rotate(Math.sin(now / 300) * 0.12)
        this.chute(ctx, u * 1.5, c.accent, c)
        ctx.restore()
      }
      ctx.fillStyle = c['wb-crate']
      ctx.strokeStyle = c['wb-crate-edge']
      ctx.lineWidth = Math.max(1.5, 2 * s)
      ctx.beginPath()
      ctx.roundRect(x - u / 2, py - u, u, u, u * 0.14)
      ctx.fill()
      ctx.stroke()
      this.emoji(ctx, itemIcon(b.item), x, py - u / 2, u * 0.66)
    }
  }

  private chute(ctx: CanvasRenderingContext2D, u: number, color: string, c: Palette) {
    ctx.strokeStyle = fade(c['text-h'], 0.55)
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const k of [-0.9, -0.3, 0.3, 0.9]) {
      ctx.moveTo(0, -u * 0.6)
      ctx.lineTo(k * u, -u * 1.7)
    }
    ctx.stroke()
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? lighter(color, 0.75) : color
      ctx.beginPath()
      ctx.moveTo(0, -u * 2.6)
      ctx.ellipse(0, -u * 1.7, u, u * 0.9, 0, Math.PI + (i * Math.PI) / 4, Math.PI + ((i + 1) * Math.PI) / 4)
      ctx.closePath()
      ctx.fill()
    }
  }

  private shells(ctx: CanvasRenderingContext2D, { view, t, colors: c }: Frame) {
    const r = view.stage === 'fire' ? view.replay : null
    if (!r) return
    const s = this.scale
    for (const shell of r.shells) {
      const last = shell.path.length / 2 - 1
      const at = (t - shell.at) / r.frameMs
      if (at < 0 || at > last) continue
      const i = Math.floor(at)
      const j = Math.min(last, i + 1)
      const k = at - i
      const x = lerp(shell.path[i * 2], shell.path[j * 2], k)
      const y = lerp(shell.path[i * 2 + 1], shell.path[j * 2 + 1], k)
      const color = this.color(shell.seat, view, c)
      // 尾巴
      ctx.lineCap = 'round'
      for (let n = 0; n < 9; n++) {
        const a = i - n
        if (a < 0) break
        const p = this.at(shell.path[a * 2], shell.path[a * 2 + 1])
        const q = a === i ? this.at(x, y) : this.at(shell.path[a * 2 + 2], shell.path[a * 2 + 3])
        ctx.strokeStyle = fade(color, 0.6 * (1 - n / 9))
        ctx.lineWidth = Math.max(1.5, (9 - n) * 0.8 * s)
        ctx.beginPath()
        ctx.moveTo(...p)
        ctx.lineTo(...q)
        ctx.stroke()
      }
      const [px, py] = this.at(x, y)
      const big = shell.weapon === 2 ? 34 : shell.weapon === 5 ? 17 : 22
      // 鑽在土裡：只看得到一點
      ctx.globalAlpha = y < height(this.ground, x) - 6 ? 0.55 : 1
      const size = Math.max(big * s, 13)
      if (py > -6) this.emoji(ctx, shell.weapon === 5 ? '💧' : WEAPONS[shell.weapon].icon, px, py, size, (t / 120) * (shell.seat % 2 ? 1 : -1))
      else {
        // 飛出畫面上面：用小箭頭標它在哪
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(px, 6)
        ctx.lineTo(px - 6, 16)
        ctx.lineTo(px + 6, 16)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    }
  }

  // ---- 牛 ----

  private color(seat: number, view: CowView, c: Palette): string {
    return view.options.teams ? c[view.seats[seat].team === 0 ? 'td-p0' : 'td-p1'] : c[SEAT_COLORS[seat % 8]]
  }

  private cow(ctx: CanvasRenderingContext2D, p: CowPose, f: Frame, ghost = false) {
    const { view, now, colors: c } = f
    // 畫得比碰撞範圍大一點，手機上才看得清楚
    const u = Math.max(this.scale * 1.18, 0.5)
    const [px, py] = this.at(p.x, p.y + p.hop)
    const color = this.color(p.seat, view, c)
    const dir = p.angle <= 90 ? 1 : -1
    ctx.save()
    ctx.translate(px, py)
    if (p.chute) {
      ctx.rotate(Math.sin(now / 420 + p.seat) * 0.1)
      ctx.save()
      ctx.translate(0, -14 * u)
      this.chute(ctx, 30 * u, color, c)
      ctx.restore()
    }
    if (p.spin) {
      ctx.translate(0, -18 * u)
      ctx.rotate(p.spin)
      ctx.translate(0, 18 * u)
    } else if (!p.chute) {
      // 站在斜坡上跟著歪
      const slope = (height(this.ground, p.x + 10) - height(this.ground, p.x - 10)) / 20
      ctx.rotate(-Math.atan(slope) * 0.7)
    }
    if (ghost) ctx.globalAlpha = 0.45
    else if (!view.seats[p.seat].online) ctx.globalAlpha = 0.6
    const oval = (x: number, y: number, rx: number, ry: number, fill: string, turn = 0) => {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.ellipse(x * dir * u, -y * u, rx * u, ry * u, turn * dir, 0, TAU)
      ctx.fill()
    }
    const leg = p.moving ? Math.sin(now / 45) * 5 : p.spin ? Math.sin(now / 50) * 6 : 0
    ctx.strokeStyle = c['cw-cow']
    ctx.lineCap = 'round'
    ctx.lineWidth = 6 * u
    for (const [x, k] of [
      [-13, 1],
      [-6, -1],
      [8, 1],
      [14, -1],
    ] as const) {
      ctx.beginPath()
      ctx.moveTo(x * dir * u, -12 * u)
      ctx.lineTo((x + leg * k) * dir * u, -3 * u)
      ctx.stroke()
      oval(x + leg * k, 1.8, 3.4, 2.2, c['cw-spot'])
    }
    // 尾巴
    ctx.strokeStyle = c['cw-cow']
    ctx.lineWidth = 2.6 * u
    ctx.beginPath()
    ctx.moveTo(-19 * dir * u, -24 * u)
    ctx.quadraticCurveTo(-29 * dir * u, -22 * u, (-27 + Math.sin(now / 260 + p.seat) * 3) * dir * u, -11 * u)
    ctx.stroke()
    // 身體、斑點、乳房
    oval(2, 10, 5, 4, c['cw-pink'])
    ctx.lineWidth = 2 * u
    ctx.strokeStyle = fade(c['cw-spot'], 0.55)
    oval(0, 20, 21, 12.5, c['cw-cow'])
    ctx.stroke()
    ctx.save()
    ctx.clip()
    oval(-11, 25, 8, 6, c['cw-spot'], 0.4)
    oval(5, 14, 6, 4.5, c['cw-spot'], -0.3)
    oval(-3, 10, 4, 3, c['cw-spot'])
    // 鞍布是座位（隊伍）的顏色
    ctx.fillStyle = color
    ctx.fillRect(-7 * u, -34 * u, 14 * u, 17 * u)
    ctx.restore()
    // 頭
    oval(17, 30.5, 3.4, 1.9, c['cw-horn'], -0.9)
    oval(26, 30.5, 3.4, 1.9, c['cw-horn'], 0.9)
    oval(14, 25.5, 4.4, 2.2, c['cw-spot'], 0.3)
    oval(29, 25.5, 4.4, 2.2, c['cw-spot'], -0.3)
    oval(22, 23.5, 8, 8.4, c['cw-cow'])
    ctx.stroke()
    oval(18.2, 27, 3.6, 4, c['cw-spot'])
    oval(23.5, 18.4, 6.6, 4.6, c['cw-pink'])
    oval(21.6, 18.4, 1, 1.4, darker(c['cw-pink'], 0.45))
    oval(25.8, 18.4, 1, 1.4, darker(c['cw-pink'], 0.45))
    const hurt = p.spin !== 0
    for (const x of [19.4, 25.6]) {
      if (hurt) {
        ctx.strokeStyle = c['cw-spot']
        ctx.lineWidth = 1.5 * u
        ctx.beginPath()
        ctx.moveTo((x - 1.6) * dir * u, -(26.6 + 1.6) * u)
        ctx.lineTo((x + 1.6) * dir * u, -(26.6 - 1.6) * u)
        ctx.moveTo((x + 1.6) * dir * u, -(26.6 + 1.6) * u)
        ctx.lineTo((x - 1.6) * dir * u, -(26.6 - 1.6) * u)
        ctx.stroke()
      } else {
        oval(x, 26.4, 2.3, 2.6, c['toon-white'])
        oval(x + 0.7, 26.4, 1.3, 1.6, c['toon-ink'])
      }
    }
    // 砲管
    const a = (p.angle * Math.PI) / 180
    ctx.save()
    ctx.translate(0, -27 * u)
    ctx.rotate(-a)
    ctx.fillStyle = darker(color, 0.45)
    ctx.beginPath()
    ctx.roundRect(-7 * u, -5.4 * u, 33 * u, 10.8 * u, 3 * u)
    ctx.fill()
    ctx.fillStyle = darker(color, 0.25)
    ctx.beginPath()
    ctx.roundRect(22 * u, -6.8 * u, 7 * u, 13.6 * u, 2 * u)
    ctx.fill()
    ctx.fillStyle = lighter(color, 0.35, 0.6)
    ctx.fillRect(-3 * u, -3.8 * u, 24 * u, 2.2 * u)
    ctx.restore()
    oval(0, 27, 5.4, 5.4, darker(color, 0.55))
    oval(0, 27, 2.2, 2.2, lighter(color, 0.4))
    ctx.restore()
  }

  /** 血條和名字；鎖定的人打勾 */
  private badge(ctx: CanvasRenderingContext2D, p: CowPose, { view, names, colors: c, font, now }: Frame) {
    if (p.chute) return
    const color = this.color(p.seat, view, c)
    const u = Math.max(this.scale * 1.18, 0.5)
    const [x, y] = this.at(p.x, p.y + p.hop)
    const px = clamp(13 * this.scale * 1.8, 10, 13)
    const name = names[p.seat].length > 7 ? `${names[p.seat].slice(0, 6)}…` : names[p.seat]
    ctx.font = `600 ${px}px ${font}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const w = Math.max(ctx.measureText(name).width + px * 0.9, 44)
    const top = y - 52 * u - px * 1.9
    const mine = p.seat === view.you
    ctx.fillStyle = darker(color, 0.14, 0.95)
    ctx.beginPath()
    ctx.roundRect(x - w / 2, top, w, px * 1.35, px * 0.5)
    ctx.fill()
    if (mine) {
      ctx.strokeStyle = c['toon-white']
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    ctx.fillStyle = inkOn(darker(color, 0.14))
    ctx.fillText(name, x, top + px * 0.72)
    // 血條
    const full = Math.max(view.options.hp, p.hp)
    const k = clamp(p.hp / full, 0, 1)
    const by = top + px * 1.35 + 2
    ctx.fillStyle = 'rgb(0 0 0 / 0.55)'
    ctx.beginPath()
    ctx.roundRect(x - 22, by, 44, 7, 3.5)
    ctx.fill()
    ctx.fillStyle = k > 0.5 ? c.ok : k > 0.25 ? c['td-gold'] : c.danger
    if (k > 0) {
      ctx.beginPath()
      ctx.roundRect(x - 21, by + 1, 42 * k, 5, 2.5)
      ctx.fill()
    }
    if (view.stage === 'plan' && view.seats[p.seat].locked) {
      const r = px * 0.62
      ctx.fillStyle = c.ok
      ctx.beginPath()
      ctx.arc(x + w / 2 + r * 0.4, top + px * 0.68, r, 0, TAU)
      ctx.fill()
      ctx.strokeStyle = inkOn(c.ok)
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.moveTo(x + w / 2, top + px * 0.68)
      ctx.lineTo(x + w / 2 + r * 0.34, top + px * 0.68 + r * 0.32)
      ctx.lineTo(x + w / 2 + r * 0.9, top + px * 0.68 - r * 0.36)
      ctx.stroke()
    }
    // 自己頭上的三角形
    if (mine && view.stage === 'plan') {
      const dy = calmMotion() ? 0 : Math.sin(now / 200) * 3
      ctx.fillStyle = color
      ctx.strokeStyle = c['toon-white']
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(x, top - 5 + dy)
      ctx.lineTo(x - 7, top - 15 + dy)
      ctx.lineTo(x + 7, top - 15 + dy)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
  }

  // ---- 瞄準 ----

  private aim(ctx: CanvasRenderingContext2D, f: Frame) {
    const { view, plan, colors: c, now } = f
    const s = this.scale
    // 上一回合打出去的軌跡
    if (this.trace.length > 4) {
      ctx.strokeStyle = fade(c['text-h'], 0.3)
      ctx.lineWidth = Math.max(1.5, 2.4 * s)
      ctx.setLineDash([3, 6])
      ctx.beginPath()
      for (let i = 0; i < this.trace.length; i += 2) ctx.lineTo(...this.at(this.trace[i], this.trace[i + 1]))
      ctx.stroke()
      ctx.setLineDash([])
    }
    if (view.you === null || !plan) return
    const me = view.seats[view.you]
    if (!me.alive) return
    const x = walkTo(view.ground, view.water, me.x, plan.walk)
    const y = height(view.ground, x)
    const color = this.color(view.you, view, c)
    if (Math.abs(x - me.x) > 3) {
      const ghost: CowPose = {
        seat: view.you,
        x,
        y,
        angle: plan.angle,
        hp: me.hp,
        alive: true,
        spin: 0,
        moving: true,
        chute: false,
        hop: 0,
      }
      this.cow(ctx, ghost, f, true)
      ctx.strokeStyle = fade(color, 0.8)
      ctx.lineWidth = 2
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      for (let k = 0; k <= 10; k++) {
        const gx = lerp(me.x, x, k / 10)
        ctx.lineTo(...this.at(gx, height(view.ground, gx) + 6))
      }
      ctx.stroke()
      ctx.setLineDash([])
    }
    if (plan.weapon === MILK) return
    // 只給頭一段：剩下的要自己抓感覺
    const path = preview(view.ground, view.wind, { x, y }, plan.angle, plan.power, 0.95)
    const flow = calmMotion() ? 0 : (now / 90) % 1
    path.forEach(([wx, wy], i) => {
      const k = i / path.length
      const [px, py] = this.at(wx, wy)
      const r = Math.max(1.6, (6 - k * 4) * s * (1 + 0.25 * Math.sin((k * 6 - flow) * TAU)))
      ctx.fillStyle = fade(color, 1 - k * 0.8)
      ctx.beginPath()
      ctx.arc(px, py, r, 0, TAU)
      ctx.fill()
      ctx.strokeStyle = fade(c['toon-white'], 0.7 * (1 - k))
      ctx.lineWidth = 1
      ctx.stroke()
    })
  }

  // ---- 播放：爆炸、扣血、落海 ----

  private events(f: Frame, poses: CowPose[]) {
    const { view, t, colors: c, play } = f
    const key = `${view.game}-${view.round}-${view.stage}`
    if (this.entered !== key) {
      this.entered = key
      if (t < 900) {
        if (view.stage === 'plan' && view.tideIn === 0) play('tide')
        else if (view.stage === 'end') play(view.you === null || view.winners.includes(view.you) ? 'win' : 'lose')
      }
    }
    const r = view.stage === 'fire' ? view.replay : null
    if (!r) return
    // 中途進來的不補播，但洞還是要挖
    const late = (ms: number) => t - ms > 500
    for (; this.done.shells < r.shells.length && r.shells[this.done.shells].at <= t; this.done.shells++) {
      const s = r.shells[this.done.shells]
      if (s.seat === view.you && s.weapon !== MILK && this.trace !== s.path && !r.shells.slice(0, this.done.shells).some((o) => o.seat === s.seat)) {
        this.trace = s.path
      }
      if (late(s.at)) continue
      const [x, y] = [s.path[0], s.path[1]]
      for (let i = 0; i < 7; i++) this.puff(x, y, 40, c['cw-sky-low'], true)
      play('shot')
    }
    r.shells.forEach((s, i) => {
      // 掉進海裡的：最後一點在水面附近
      const end = s.at + (s.path.length / 2 - 1) * r.frameMs
      if (t < end || this.done.gone.has(i)) return
      this.done.gone.add(i)
      const [x, y] = [s.path[s.path.length - 2], s.path[s.path.length - 1]]
      if (late(end) || y > view.water + 12 || x < 0 || x > WIDTH || height(this.ground, x) > view.water) return
      this.splash(x, c)
      play('splash')
    })
    for (; this.done.blasts < r.blasts.length && r.blasts[this.done.blasts].at <= t; this.done.blasts++) {
      const b = r.blasts[this.done.blasts]
      if (b.weapon === MOUND) heap(this.ground, b.x, b.y, b.r)
      else if (b.weapon !== WARP) carve(this.ground, b.x, b.y, b.r)
      if (b.r > 0) {
        for (let i = Math.max(0, Math.ceil((b.x - b.r) / COL)); i < COLS && i * COL < b.x + b.r; i++) {
          this.bare[i] = 1
        }
      }
      if (late(b.at)) continue
      if (b.weapon === WARP) {
        for (let i = 0; i < 26; i++) this.puff(b.x, b.y + 20, 120, c['td-p4'])
        play('warp')
        continue
      }
      if (b.weapon !== MOUND) this.flashes.push({ x: b.x, y: b.y, r: b.r, life: 0 })
      for (let i = 0; i < b.r * 0.5; i++) this.puff(b.x, b.y, 90 + b.r * 2.4, i % 3 ? c['cw-dirt'] : c['cw-deep'])
      for (let i = 0; i < 8; i++) this.puff(b.x, b.y, b.r * 0.9, c['cw-smoke'], true)
      this.shake = Math.max(this.shake, b.r * 0.16)
      play(b.weapon === MOUND ? 'thud' : b.r > 80 ? 'bigboom' : 'boom')
    }
    for (; this.done.hurts < r.hurts.length && r.hurts[this.done.hurts][0] <= t; this.done.hurts++) {
      const [ms, seat, change] = r.hurts[this.done.hurts]
      if (late(ms) || change === 0) continue
      const p = poses[seat]
      this.pops.push({
        x: p.x + (Math.random() - 0.5) * 20,
        y: p.y + 70,
        text: change > 0 ? `+${change}` : `${change}`,
        color: change > 0 ? c.ok : c.danger,
        life: 0,
        big: change <= -30,
      })
      play(change > 0 ? 'heal' : 'moo')
    }
    for (; this.done.deaths < r.deaths.length && r.deaths[this.done.deaths][0] <= t; this.done.deaths++) {
      const [ms, seat, wet] = r.deaths[this.done.deaths]
      if (late(ms)) continue
      const p = poses[seat]
      if (wet) {
        this.splash(p.x, c)
        play('splash')
      } else for (let i = 0; i < 18; i++) this.puff(p.x, p.y + 20, 130, i % 2 ? c['cw-cow'] : c['cw-spot'])
      const x = clamp(p.x, 60, WIDTH - 60)
      this.pops.push({ x, y: Math.max(p.y, view.water) + 60, text: wet ? '落海了！' : '變牛排了！', color: c['td-gold'], life: -150, big: true })
    }
    for (; this.done.picks < r.picks.length && r.picks[this.done.picks][0] <= t; this.done.picks++) {
      const [ms, seat, , item] = r.picks[this.done.picks]
      if (late(ms)) continue
      const p = poses[seat]
      this.pops.push({ x: p.x, y: p.y + 95, text: itemName(item), color: c['td-gold'], life: -100 })
      play('pick')
    }
  }

  private puff(x: number, y: number, push: number, color: string, smoke = false) {
    if (calmMotion() && Math.random() < 0.7) return
    const a = Math.random() * TAU
    const v = push * (0.3 + Math.random() * 0.8)
    this.dots.push({
      x,
      y,
      vx: Math.cos(a) * v,
      vy: smoke ? 20 + Math.random() * 30 : Math.abs(Math.sin(a)) * v * 1.2 + 30,
      life: 0,
      span: smoke ? 700 + Math.random() * 500 : 600 + Math.random() * 500,
      size: smoke ? 9 + Math.random() * 9 : 2.5 + Math.random() * 4,
      color,
      smoke,
    })
  }

  private splash(x: number, c: Palette) {
    for (let i = 0; i < 26; i++) this.puff(x, this.water + 4, 170, lighter(c['cw-water'], 0.5))
  }

  private effects(ctx: CanvasRenderingContext2D, { view, dt, colors: c }: Frame) {
    const s = this.scale
    for (const b of this.flashes) {
      b.life += dt
      const k = b.life / FLASH
      const [x, y] = this.at(b.x, b.y)
      const r = b.r * s * (0.45 + 0.75 * Math.min(1, k * 2.6))
      const a = clamp(1 - k, 0, 1)
      const fire = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, r))
      fire.addColorStop(0, lighter(c['td-gold'], 0.86, a))
      fire.addColorStop(0.45, lighter(c['td-gold'], 0.2, a))
      fire.addColorStop(0.8, mix(c['td-gold'], c.danger, 0.6, a * 0.85))
      fire.addColorStop(1, fade(c.danger, 0))
      ctx.fillStyle = fire
      ctx.beginPath()
      ctx.arc(x, y, Math.max(1, r), 0, TAU)
      ctx.fill()
      ctx.strokeStyle = `rgb(255 255 255 / ${a * 0.7})`
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.arc(x, y, b.r * s * (0.6 + k * 0.9), 0, TAU)
      ctx.stroke()
    }
    this.flashes = this.flashes.filter((b) => b.life < FLASH)
    if (view.stage === 'end' && !calmMotion() && Math.random() < dt / 40) {
      const x = this.cam.x + (Math.random() - 0.5) * this.cam.span
      this.dots.push({
        x,
        y: this.cam.low + (this.cam.span * this.size.h) / this.size.w,
        vx: 0,
        vy: 0,
        life: 0,
        span: 2600,
        size: 5,
        color: c[SEAT_COLORS[Math.floor(Math.random() * 8)]],
      })
    }
    const step = dt / 1000
    for (const d of this.dots) {
      d.life += dt
      const k = d.life / d.span
      d.x += d.vx * step
      d.y += d.vy * step
      if (d.smoke) {
        d.vx *= 1 - 2.4 * step
        d.size += 13 * step
      } else d.vy -= (d.span > 2000 ? 130 : 330) * step
      const [x, y] = this.at(d.x, d.y)
      ctx.fillStyle = fade(d.color, clamp(d.smoke ? 0.5 * (1 - k) : 1.5 - 1.5 * k, 0, 1))
      ctx.beginPath()
      ctx.arc(x, y, Math.max(1, d.size * s), 0, TAU)
      ctx.fill()
    }
    this.dots = this.dots.filter((d) => d.life < d.span)
  }

  private texts(ctx: CanvasRenderingContext2D, { dt, font, colors: c }: Frame) {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const p of this.pops) {
      p.life += dt
      if (p.life < 0) continue
      const k = p.life / 1300
      const size = (p.big ? 23 : 17) * (k < 0.1 ? 0.6 + k * 5 : 1)
      const [x, y] = this.at(p.x, p.y + k * 55)
      ctx.globalAlpha = clamp(2.5 - k * 2.5, 0, 1)
      ctx.font = `800 ${size}px ${font}`
      ctx.lineWidth = size * 0.24
      ctx.strokeStyle = c['toon-ink']
      ctx.strokeText(p.text, clamp(x, 40, this.size.w - 40), Math.max(16, y))
      ctx.fillStyle = lighter(p.color, 0.25)
      ctx.fillText(p.text, clamp(x, 40, this.size.w - 40), Math.max(16, y))
      ctx.globalAlpha = 1
    }
    this.pops = this.pops.filter((p) => p.life < 1300)
  }

  /** 看不到整座島的時候，上面有一條小地圖 */
  private map(ctx: CanvasRenderingContext2D, { view, colors: c }: Frame, poses: CowPose[]) {
    const { w } = this.size
    if (clamp(w / 0.44, 760, WIDTH) >= WIDTH || view.stage === 'drop') {
      this.mini = null
      return
    }
    const m = (this.mini = { x: 8, y: 40, w: w - 16, h: 34 })
    const x = (v: number) => m.x + (v / WIDTH) * m.w
    const y = (v: number) => m.y + m.h - clamp(v / 560, 0, 1) * (m.h - 4)
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(m.x, m.y, m.w, m.h, 7)
    ctx.fillStyle = fade(c.surface, 0.55)
    ctx.fill()
    ctx.clip()
    ctx.beginPath()
    ctx.moveTo(m.x, m.y + m.h)
    for (let i = 0; i < COLS; i += 4) ctx.lineTo(x(i * COL), y(this.ground[i]))
    ctx.lineTo(m.x + m.w, m.y + m.h)
    ctx.fillStyle = c['cw-dirt']
    ctx.fill()
    ctx.fillStyle = fade(c['cw-water'], 0.75)
    ctx.fillRect(m.x, y(this.water), m.w, m.h)
    for (const p of poses) {
      if (!p.alive) continue
      ctx.fillStyle = this.color(p.seat, view, c)
      ctx.beginPath()
      ctx.arc(x(p.x), y(p.y + 40), p.seat === view.you ? 5 : 3.6, 0, TAU)
      ctx.fill()
      ctx.strokeStyle = c['toon-white']
      ctx.lineWidth = p.seat === view.you ? 1.8 : 0.8
      ctx.stroke()
    }
    ctx.restore()
    ctx.strokeStyle = c['text-h']
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.roundRect(x(this.cam.x - this.cam.span / 2), m.y, (this.cam.span / WIDTH) * m.w, m.h, 6)
    ctx.stroke()
  }
}
