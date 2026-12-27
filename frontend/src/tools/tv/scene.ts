// 老電視：節目（programs.ts）→ 訊號和映像管（looks.ts）→ 照亮 Blender 算好的客廳（plates/），還有所有摸得到的東西。
import type { Kit, Shader, Target, Tex } from '../kit/scene/gl'
import { Loader } from '../kit/scene/load'
import { Post } from '../kit/scene/post'
import type { Point, Scene, Setup } from '../kit/scene/Stage'
import * as looks from './looks'
import { AERIAL, AIM, CAST, COVER, DUCK, EYE, GLASS, KNOBS, LAMP, RATIO, STREET, SWITCH, TURN, WALL, WAVE } from './looks'
import { clipUrl, H, pong, PROGRAMMES, W, type Ctx } from './programs'

const FILES = import.meta.glob<string>('./plates/*.webp', { eager: true, query: '?url&no-inline', import: 'default' })

export type Hour = 'night' | 'dusk' | 'day'
export type Fault = 'roll' | 'tear' | 'ghost'
type Vec = [number, number, number]
type Noise = 'clunk' | 'on' | 'off' | 'slap' | 'squeak' | 'lamp' | 'rod'

export interface Status {
  on: boolean
  channel: number
  /** 收訊（0～1） */
  signal: number
  fault: Fault | null
}

export interface Options {
  lamp: boolean
  hour: Hour
  near: boolean
  /** 電視自己的音量（0～1），也是下面那個旋鈕的位置 */
  volume: number
}

/** 天光、街燈（夕陽）在每個時段的顏色和亮度 */
const HOURS: Record<Hour, { sky: Vec; sun: Vec; gain: number }> = {
  night: { sky: [0.012, 0.02, 0.038], sun: [0.05, 0.078, 0.125], gain: 1.25 },
  dusk: { sky: [0.1, 0.1, 0.125], sun: [1.15, 0.52, 0.17], gain: 1 },
  day: { sky: [0.8, 0.86, 0.92], sun: [0.55, 0.5, 0.42], gain: 0.92 },
}
const BOUNCE = [0.075, 0.052, 0.028]
const ROD = 0.3
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const ease = (from: number, to: number, dt: number, rate: number) => from + (to - from) * (1 - Math.exp(-dt * rate))

/** 電視自己的座標 → 客廳 */
const onto = ([x, y, z]: readonly [number, number, number]): Vec => [x * Math.cos(TURN) + z * Math.sin(TURN), y, -x * Math.sin(TURN) + z * Math.cos(TURN)]
/** 客廳裡的一點 → z = 0 的平面（畫面） */
const flat = (p: Vec): [number, number] => {
  const k = EYE[2] / (EYE[2] - p[2])
  return [EYE[0] + (p[0] - EYE[0]) * k, EYE[1] + (p[1] - EYE[1]) * k]
}

type Grab = { what: 'rod'; side: 0 | 1 } | { what: 'knob'; which: 'channel' | 'volume'; x: number; y: number; from: number; moved: boolean } | { what: 'pong' }

export class Television implements Scene {
  onStatus: (s: Status) => void = () => {}
  onNoise: (kind: Noise, force: number) => void = () => {}
  /** 使用者轉了電視上的音量鈕、拉了檯燈 */
  onVolume: (v: number) => void = () => {}
  onLamp: () => void = () => {}

  private options: Options = { lamp: true, hour: 'night', near: false, volume: 0.6 }
  private kit: Kit
  private post: Post
  private tex: Record<'lamp' | 'window' | 'street' | 'screen0' | 'screen1' | 'tint' | 'mask' | 'wall' | 'knob-channel' | 'knob-volume', Tex>
  private shaders: Record<'signal' | 'tiles' | 'room', Shader>
  private wave: [Target, Target]
  private tiles: Target
  private done: Target | null = null
  private size = { w: 1, h: 1 }
  private view = { x: 0, y: AIM, w: 0.75, h: 0.47 }
  private zoom = 0
  private time = 0

  private canvas: HTMLCanvasElement
  private paint: Ctx
  private drawn: Tex
  private video: HTMLVideoElement
  private film: Tex
  private filmReady = false
  private drawAt = 0
  private page: Tex
  private pageDay = -1

  private on = true
  private power = 0
  private width = 1
  private height = 1
  private spot = 0
  private channel = 1
  private static_ = 0
  private rods: [number, number] = [-0.56, 0.62]
  private bend = [0, 0]
  private bendSpeed = [0, 0]
  private fault: Fault | null = null
  private faultAt = 70
  private faultPart = 0
  private roll = 0
  private shake = 0
  private shakeSpeed = 0
  private duck = 0
  private duckSpeed = 0
  private turn: { channel: number; volume: number } = { channel: 0.1, volume: 0.6 }
  private lampOn = 1
  private lights = { sky: [...HOURS.night.sky] as Vec, sun: [...HOURS.night.sun] as Vec, gain: 1.2 }
  private grab: Grab | null = null
  private tell = 0
  private hover = 0

  constructor(kit: Kit, tex: Television['tex']) {
    this.kit = kit
    this.tex = tex
    this.post = new Post(kit)
    this.shaders = { signal: kit.shader('signal', looks.SIGNAL), tiles: kit.shader('tiles', looks.TILES), room: kit.shader('room', looks.ROOM) }
    const wave = () => kit.target(WAVE[0], WAVE[1], 'half4', { mips: true })
    this.wave = [wave(), wave()]
    this.tiles = kit.target(3, 2, 'half4', { linear: false })
    this.canvas = document.createElement('canvas')
    this.canvas.width = W
    this.canvas.height = H
    this.paint = this.canvas.getContext('2d')!
    this.drawn = kit.texture(W, H, 'rgba8')
    this.film = kit.picture(this.canvas, { mips: false })
    this.page = kit.texture(430, 565, 'srgb8', { mips: true })
    const v = document.createElement('video')
    v.muted = true
    v.loop = true
    v.playsInline = true
    v.setAttribute('playsinline', '')
    v.preload = 'auto'
    this.video = v
    this.tune(this.channel)
  }

  // ───────────── 畫面 ─────────────

  resize(w: number, h: number) {
    this.size = { w, h }
    this.kit.drop(this.done)
    this.done = this.kit.target(w, h, 'half4')
    this.post.resize(w, h)
    this.aim()
  }

  private aim() {
    const ratio = this.size.w / this.size.h
    const tall = COVER / RATIO
    // 遠：橫的看得到檯燈和牆上的日曆，直的（手機）剛好一台電視；近：螢幕佔滿
    let w = ratio > 1 ? Math.min(COVER, 1.04 + ratio * 0.325) : 0.8
    let h = w / ratio
    let x = ratio > 1 ? 0.074 : -0.015
    let y = ratio > 1 ? 0.3 : 0.33
    const nw = ratio > 1 ? Math.max(0.6, 0.4 * ratio) : 0.47
    const k = this.zoom * this.zoom * (3 - 2 * this.zoom)
    w += (nw - w) * k
    h = w / ratio
    x += ((ratio > 1 ? -0.02 : -0.085) - x) * k
    y += (0.262 - y) * k
    const lo = EYE[0] - COVER / 2
    x = clamp(x, lo + w / 2, lo + COVER - w / 2)
    if (h < tall) y = clamp(y, AIM - tall / 2 + h / 2, AIM + tall / 2 - h / 2)
    else y = AIM
    this.view = { x, y, w: w / 2, h: h / 2 }
  }

  private plane(p: Point): [number, number] {
    const { view } = this
    return [view.x + (p.x * 2 - 1) * view.w, view.y + (1 - p.y * 2) * view.h]
  }

  /** 畫面上的一點，打在電視正面的哪裡（電視自己的座標） */
  private front([x, y]: [number, number], z = 0.2): [number, number] {
    const c = Math.cos(TURN)
    const s = Math.sin(TURN)
    const local = (p: Vec): Vec => [p[0] * c - p[2] * s, p[1], p[0] * s + p[2] * c]
    const e = local([...EYE])
    const d = local([x - EYE[0], y - EYE[1], -EYE[2]])
    const t = (z - e[2]) / d[2]
    return [e[0] + d[0] * t, e[1] + d[1] * t]
  }

  /** 天線的一根：底座 → 尖端（客廳的座標） */
  private rod(side: 0 | 1): [Vec, Vec] {
    const a = this.rods[side] + this.bend[side]
    const foot: [number, number, number] = [AERIAL[0] + (side ? 0.011 : -0.011), AERIAL[1], AERIAL[2]]
    // 尖端稍微往前倒
    return [onto(foot), onto([foot[0] + Math.sin(a) * ROD, foot[1] + Math.cos(a) * ROD, foot[2] + (side ? 0.03 : 0.045)])]
  }

  // ───────────── 操作 ─────────────

  set(options: Partial<Options>) {
    Object.assign(this.options, options)
  }

  toggle(on = !this.on) {
    if (on === this.on) return
    this.on = on
    this.onNoise(on ? 'on' : 'off', 1)
    if (on) {
      this.power = -1.1
      this.width = this.height = 0.86
      this.spot = 0
      void this.video.play().catch(() => {})
    } else this.video.pause()
    this.report()
  }

  /** 轉到第幾台（從 0 開始） */
  tune(channel: number, noisy = false) {
    const n = PROGRAMMES.length
    this.channel = ((channel % n) + n) % n
    this.static_ = 1
    this.drawAt = 0
    if (noisy) this.onNoise('clunk', 1)
    const { clip } = PROGRAMMES[this.channel]
    const url = clip && clipUrl(clip)
    this.filmReady = false
    this.video.pause()
    const { gl } = this.kit
    gl.bindTexture(gl.TEXTURE_2D, this.film.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]))
    if (url) {
      this.video.src = url
      if (this.on) void this.video.play().catch(() => {})
    }
    pong.aim = null
    this.report()
  }

  step(by: number) {
    if (!this.on) return this.toggle(true)
    this.tune(this.channel + by, true)
  }

  /** 使用者點過畫面以後，不准自動播放的瀏覽器也可以播了 */
  wake() {
    if (this.on && this.video.src) void this.video.play().catch(() => {})
  }

  slap() {
    this.shakeSpeed += 1.5
    for (const i of [0, 1]) this.bendSpeed[i] += (Math.random() - 0.5) * 7
    this.onNoise('slap', 1)
    this.static_ = Math.max(this.static_, 0.45)
    if (this.fault) {
      // 拍一下通常就好了，偶爾要拍兩下
      if (Math.random() < 0.7) this.fault = null
      this.faultAt = 60 + Math.random() * 80
    }
    this.report()
  }

  private hit(p: Point): Grab | 'power' | 'duck' | 'lamp' | 'body' | null {
    const at = this.plane(p)
    const wide = p.touch ? 1.5 : 1
    const near = (v: [number, number], r: number) => Math.hypot(v[0] - at[0], v[1] - at[1]) < r * wide
    for (const side of [0, 1] as const) {
      const [a, b] = this.rod(side).map(flat) as [[number, number], [number, number]]
      const d = [b[0] - a[0], b[1] - a[1]]
      const t = clamp(((at[0] - a[0]) * d[0] + (at[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2), 0, 1)
      if (t > 0.2 && near([a[0] + d[0] * t, a[1] + d[1] * t], 0.02 + 0.025 * t)) return { what: 'rod', side }
    }
    const [x, y] = this.front(at)
    if (near(flat([DUCK[0], 0.045, DUCK[2]]), 0.055)) return 'duck'
    if (Math.hypot(x - SWITCH[0], y - SWITCH[1]) < 0.019 * wide) return 'power'
    for (const which of ['channel', 'volume'] as const) {
      const [cx, cy] = KNOBS[which]
      if (Math.hypot(x - cx, y - cy) < 0.038) return { what: 'knob', which, x: at[0], y: at[1], from: this.turn[which], moved: false }
    }
    const lamp = flat([...LAMP])
    if (Math.abs(at[0] - lamp[0]) < 0.17 && at[1] > lamp[1] - 0.2 && at[1] < lamp[1] + 0.13) return 'lamp'
    if (this.on && PROGRAMMES[this.channel].draw === pong.draw && Math.abs(x - GLASS.x) < GLASS.a && Math.abs(y - GLASS.y) < GLASS.b) return { what: 'pong' }
    if (Math.abs(x) < 0.3 && y > 0 && y < 0.46) return 'body'
    return null
  }

  down(p: Point): boolean {
    const got = this.hit(p)
    if (got === 'power') this.toggle()
    else if (got === 'duck') {
      this.duckSpeed = 5
      this.onNoise('squeak', 1)
    } else if (got === 'lamp') this.onLamp()
    else if (got === 'body') this.slap()
    else if (got) {
      this.grab = got
      if (got.what === 'rod') this.onNoise('rod', 0.5)
      if (got.what === 'pong') this.play(p)
      return true
    }
    return false
  }

  private play(p: Point) {
    const y = this.front(this.plane(p))[1]
    pong.aim = clamp(0.5 - (y - GLASS.y) / (GLASS.b * 1.9), 0, 1)
  }

  move(p: Point, held: boolean): string | void {
    const { grab } = this
    if (held && grab) {
      const at = this.plane(p)
      if (grab.what === 'rod') {
        const [a] = this.rod(grab.side)
        const foot = flat(a)
        const angle = Math.atan2(at[0] - foot[0], Math.max(at[1] - foot[1], 0.01))
        this.rods[grab.side] = grab.side ? clamp(angle, 0.04, 1.4) : clamp(angle, -1.4, -0.04)
        return 'grabbing'
      }
      if (grab.what === 'knob') {
        // 往右、往上拖都是順時針
        const by = (at[0] - grab.x + (at[1] - grab.y)) * 3.2
        if (Math.abs(by) > 0.02) grab.moved = true
        if (grab.which === 'volume') {
          this.turn.volume = clamp(grab.from + by, 0, 1)
          this.options.volume = this.turn.volume
          this.onVolume(this.turn.volume)
        } else {
          const want = Math.round((grab.from + by) * 10)
          const n = PROGRAMMES.length
          if ((((want % n) + n) % n) !== this.channel) {
            if (!this.on) this.toggle(true)
            this.tune(want, true)
          }
        }
        return 'grabbing'
      }
      this.play(p)
      return 'none'
    }
    const got = this.hit(p)
    if (got === null) return
    if (typeof got === 'object') {
      if (got.what === 'pong') {
        if (!p.touch) this.play(p)
        this.hover = 0.4
        return 'none'
      }
      return 'grab'
    }
    return 'pointer'
  }

  up() {
    const { grab } = this
    this.grab = null
    // 沒有拖、只是點一下頻道鈕：下一台
    if (grab?.what === 'knob' && grab.which === 'channel' && !grab.moved) this.step(1)
  }

  // ───────────── 每一格 ─────────────

  private reception(): number {
    const { best } = PROGRAMMES[this.channel]
    const d = Math.hypot(this.rods[0] + this.bend[0] - best[0], this.rods[1] + this.bend[1] - best[1])
    const drift = 0.035 * Math.sin(this.time * 0.6) + 0.025 * Math.sin(this.time * 1.7 + 2)
    return clamp(1.24 * Math.exp(-((d / 0.42) ** 2)) + drift - 0.04, 0, 1)
  }

  private report() {
    this.onStatus({ on: this.on, channel: this.channel, signal: this.reception(), fault: this.fault })
  }

  private life(dt: number) {
    const o = this.options
    this.time += dt
    this.zoom += clamp((o.near ? 1 : 0) - this.zoom, -dt * 1.5, dt * 1.5)
    this.aim()
    this.lampOn = ease(this.lampOn, o.lamp ? 1 : 0, dt, o.lamp ? 14 : 9)
    const want = HOURS[o.hour]
    for (const k of ['sky', 'sun'] as const) for (let i = 0; i < 3; i++) this.lights[k][i] = ease(this.lights[k][i], want[k][i], dt, 2.2)
    // 眼睛習慣暗：關燈以後慢慢看得到東西
    const dark = o.hour === 'night' && !o.lamp ? 1.45 : 1
    this.lights.gain = ease(this.lights.gain, want.gain * dark, dt, 1.2)

    // 電源：開機要熱一下；關機先縮成一條線，再縮成一點
    if (this.on) {
      this.power = Math.min(1, this.power + dt * (this.power < 0 ? 1 : 1.6))
      this.width = ease(this.width, 1, dt, 3)
      this.height = ease(this.height, 1, dt, 3)
      this.spot = 0
    } else if (this.power > 0) {
      this.height = Math.max(0.004, this.height * Math.exp(-dt * 34))
      if (this.height < 0.02) this.width = Math.max(0.002, this.width * Math.exp(-dt * 26))
      if (this.width < 0.02) {
        this.power = 0
        this.spot = 1
      }
    } else this.spot *= Math.exp(-dt * 2.1)

    this.static_ = Math.max(0, this.static_ - dt * 3.4)
    // 偶爾會自己出毛病，要拍一下才會好
    if (this.on) this.faultAt -= dt
    if (this.faultAt < 0 && !this.fault) {
      this.fault = (['roll', 'tear', 'ghost'] as const)[Math.floor(Math.random() * 3)]
      this.faultAt = 60 + Math.random() * 80
      this.report()
    }
    this.faultPart = ease(this.faultPart, this.fault ? 1 : 0, dt, 3)
    if (this.fault === 'roll') this.roll += dt * (0.55 + 0.35 * Math.sin(this.time * 0.8))
    else this.roll = ease(this.roll, Math.round(this.roll), dt, 5)

    // 彈簧：電視被拍、天線晃、小鴨被捏
    const spring = (x: number, v: number, stiff: number, damp: number): [number, number] => {
      const n = 4
      for (let i = 0; i < n; i++) {
        v += (-stiff * x - damp * v) * (dt / n)
        x += v * (dt / n)
      }
      return [x, v]
    }
    ;[this.shake, this.shakeSpeed] = spring(this.shake, this.shakeSpeed, 5200, 26)
    for (const i of [0, 1]) [this.bend[i], this.bendSpeed[i]] = spring(this.bend[i], this.bendSpeed[i], 900 + i * 180, 5)
    ;[this.duck, this.duckSpeed] = spring(this.duck, this.duckSpeed, 420, 9)

    // 旋鈕卡進下一格
    if (!(this.grab?.what === 'knob' && this.grab.which === 'volume')) this.turn.volume = ease(this.turn.volume, o.volume, dt, 16)
    let d = this.channel / 10 - this.turn.channel
    d -= Math.round(d)
    this.turn.channel += d * (1 - Math.exp(-dt * 26))

    this.hover -= dt
    if (this.hover < 0 && this.grab?.what !== 'pong') pong.aim = this.hover < -4 ? null : pong.aim
    this.tell += dt
    if (this.tell > 0.25) {
      this.tell = 0
      this.report()
    }
  }

  /** 節目的畫面：畫布或短片，一秒三十張 */
  private picture(dt: number): Tex {
    const show = PROGRAMMES[this.channel]
    const { gl } = this.kit
    if (show.clip) {
      const v = this.video
      if (v.readyState >= 2) {
        gl.bindTexture(gl.TEXTURE_2D, this.film.tex)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, v)
        this.filmReady = true
      }
      return this.film
    }
    this.drawAt -= dt
    if (this.drawAt <= 0 && show.draw) {
      const step = Math.max(1 / 30, dt)
      this.drawAt += step
      if (this.drawAt < -0.1) this.drawAt = 0
      this.paint.setTransform(1, 0, 0, 1, 0, 0)
      show.draw(this.paint, this.time, step)
      gl.bindTexture(gl.TEXTURE_2D, this.drawn.tex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas)
    }
    return this.drawn
  }

  /** 日曆：過了午夜就換一張 */
  private today() {
    const d = new Date()
    if (d.getDate() === this.pageDay) return
    this.pageDay = d.getDate()
    const { width, height } = this.page
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const c = canvas.getContext('2d')!
    const rest = d.getDay() === 0 || d.getDay() === 6
    const ink = rest ? '#c22a20' : '#1d5a3c'
    c.fillStyle = '#fff'
    c.fillRect(0, 0, width, height)
    c.fillStyle = ink
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    const put = (s: string, x: number, y: number, font: string) => {
      c.font = font
      c.fillText(s, x, y)
    }
    const kai = '"DFKai-SB", "BiauKai", "Kaiti TC", STKaiti, KaiTi, serif'
    put(`${d.getFullYear()} 年`, width * 0.22, 62, `700 36px ${kai}`)
    put(`${d.getMonth() + 1} 月`, width * 0.76, 62, `700 54px ${kai}`)
    c.fillRect(24, 104, width - 48, 5)
    put(String(d.getDate()), width / 2, 262, '700 268px Georgia, "Times New Roman", serif')
    put(`星期${'日一二三四五六'[d.getDay()]}`, width / 2, 432, `700 58px ${kai}`)
    c.fillRect(24, 474, width - 48, 3)
    put('宜　看電視　發呆', width / 2, 505, `700 30px ${kai}`)
    put('忌　加班　早起', width / 2, 542, `700 30px ${kai}`)
    const { gl } = this.kit
    gl.bindTexture(gl.TEXTURE_2D, this.page.tex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  frame(dt: number) {
    this.life(dt)
    this.today()
    const { kit, shaders, tex, view, lights, size } = this
    const { gl } = kit
    const show = PROGRAMMES[this.channel]
    const signal = this.reception()
    const prog = this.picture(dt)
    const fault = (k: Fault) => (this.fault === k ? this.faultPart : 0)
    const snow = clamp(1 - signal + this.static_ * 1.2 + (show.clip && !this.filmReady ? 1 : 0), 0, 1)
    const [from, to] = this.wave
    kit.fill(shaders.signal, to, {
      prog,
      prev: from,
      size: [this.width, this.height],
      time: this.time % 1000,
      snow,
      ghost: clamp(0.55 * (1 - signal) + 0.8 * fault('ghost'), 0, 1),
      roll: ((this.roll % 1) + 1) % 1,
      tear: clamp(fault('tear') * 0.8 + this.static_ * 0.5 + Math.abs(this.shake) * 60, 0, 1),
      hum: 0.05 + 0.12 * (1 - signal),
      mono: show.mono ? 1 : 0,
      live: 1,
      beam: this.power > 0 ? this.power ** 1.6 * (1 + 0.35 * Math.sin(Math.min(1, this.power) * Math.PI)) : 0,
      spot: this.spot,
      keep: Math.exp(-dt * 38),
      soft: 0,
    })
    this.wave = [to, from]
    gl.bindTexture(gl.TEXTURE_2D, to.tex)
    gl.generateMipmap(gl.TEXTURE_2D)
    kit.fill(shaders.tiles, this.tiles, { wave: to })

    const rods = [this.rod(0), this.rod(1)] as const
    const pack = (i: 0 | 1) => rods.flatMap((r) => [...flat(r[i]), 0, 0])
    // 街燈照過天線，影子落在牆上的哪裡
    const cast = (p: Vec) => {
      const k = (STREET[2] - WALL) / (STREET[2] - p[2])
      return [STREET[0] + (p[0] - STREET[0]) * k, STREET[1] + (p[1] - STREET[1]) * k]
    }
    const now = new Date()
    const sec = now.getSeconds()
    // 秒針一格一格跳，跳的時候會彈一下
    const part = now.getMilliseconds() / 1000
    const tick = sec + (part < 0.09 ? part / 0.09 : 1 + 0.18 * Math.exp(-(part - 0.09) * 26) * Math.sin((part - 0.09) * 90)) - 1
    const min = now.getMinutes() + sec / 60
    const hand = (turn: number) => [Math.sin(turn * Math.PI * 2), Math.cos(turn * Math.PI * 2)]
    const warm = this.lampOn * (1 + 0.004 * Math.sin(this.time * 47))
    const done = this.done!
    kit.fill(shaders.room, done, {
      lamp: tex.lamp,
      sky: tex.window,
      street: tex.street,
      screen0: tex.screen0,
      screen1: tex.screen1,
      tint: tex.tint,
      mask: tex.mask,
      wall: tex.wall,
      knobA: tex['knob-channel'],
      knobB: tex['knob-volume'],
      wave: to,
      tiles: this.tiles,
      page: this.page,
      view: [view.x, view.y, view.w, view.h],
      lampLight: [warm * 1.5, warm * 1.5, warm * 1.5],
      // 檯燈在房間裡彈來彈去的光，暗的那一邊才看得到東西
      skyLight: lights.sky.map((v, i) => v + warm * BOUNCE[i]),
      sunLight: lights.sun,
      shake: [this.shake * 0.9, -Math.abs(this.shake) * 0.35],
      squash: [this.duck * 1.2, 0],
      turns: [this.turn.channel, 0.08 + this.turn.volume * 0.84],
      hands: [...hand(((now.getHours() % 12) + min / 60) / 12), ...hand(min / 60), ...hand(tick / 60)],
      rodA: pack(0),
      rodB: pack(1),
      shade: rods.flatMap((r) => [...cast(r[0]), ...cast(r[1])]),
      px: (view.w * 2) / size.w,
      spill: CAST,
    })
    const g = lights.gain
    this.post.run(done, null, this.time, { bloom: 0.085, knee: 0.8, vignette: 0.42, noise: 0.02, gain: [g, g, g] })
  }

  dispose() {
    this.video.pause()
    this.video.removeAttribute('src')
    this.video.load()
  }
}

export async function createTelevision({ kit, signal, progress }: Setup): Promise<Television> {
  const load = new Loader(kit, FILES, signal, progress)
  const color = { color: true, mips: true }
  const names = ['lamp', 'window', 'street', 'screen0', 'screen1', 'tint', 'mask', 'wall', 'knob-channel', 'knob-volume'] as const
  const got = await Promise.all(names.map((n) => load.picture(`./plates/${n}.webp`, n === 'mask' || n === 'wall' ? { mips: true } : n.startsWith('knob') ? { color: true, mips: false } : color)))
  return new Television(kit, Object.fromEntries(names.map((n, i) => [n, got[i]])) as Television['tex'])
}
