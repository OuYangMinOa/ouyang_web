// 球碰到會有反應的東西（環島、跳島）：機關怎麼動由物理決定，這裡加上粒子、聲音和畫面上的一句話。
//
// 地圖檔裡每一個開關都寫著要做什麼（`fx`）。碰到的那一刻呼叫 `cue`；會持續一陣子的（分開的海、順風、引線）
// 每一格照開關的時間畫，中途才進來的人看到的也一樣。
import { CanvasTexture, Color, GLSL3, Mesh, PlaneGeometry, ShaderMaterial, SRGBColorSpace, Vector3, type IUniform } from 'three'
import type { Light, Mark, World } from './assets'
import { Crop } from './crop'
import { Look, type Fx } from './fx'
import { cueOf, Fuse, Tides } from './isles'
import { COMMON } from './look'
import { HZ, luck, Mat, Phase, type GolfEvent, type Lit, type Physics } from './physics'
import type { Sounds } from './sounds'
import type { Fireworks } from './toys'
import type { View } from './view'

/** 測速看板上的時速是球速的幾倍（`maps/taiwan.py` 的 KMH） */
const KMH = 13

const c = (r: number, g: number, b: number) => new Color(r, g, b)
const WHITE = c(0.95, 0.98, 1)
const FOAM = [c(0.92, 0.98, 1), c(0.70, 0.90, 0.95)]
const WOOL = [c(0.98, 0.96, 0.92), c(0.90, 0.88, 0.84)]
const GOLD = [c(1.9, 1.35, 0.5), c(1.6, 0.95, 0.25)]
const STRAW = [c(0.95, 0.72, 0.26), c(0.80, 0.58, 0.20), c(0.98, 0.84, 0.45)]
const PETAL = [c(1.0, 0.55, 0.68), c(1.0, 0.78, 0.84), c(0.95, 0.92, 0.75)]
const DUST = c(0.82, 0.76, 0.68)
const PARTY = ['#e2566a', '#4f86a0', '#e8b23c', '#6fae5f', '#fff6e4'].map((v) => new Color(v))
const HOT = [c(3.2, 2.0, 0.8), c(2.6, 1.0, 0.22)]
const BUBBLE = c(0.75, 0.95, 1)
const GUST = [c(0.95, 0.97, 1), c(0.80, 0.88, 1)]

/** 九宮格的八條線 */
const LINES = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [1, 4, 7], [2, 5, 8], [3, 6, 9], [1, 5, 9], [3, 5, 7]]
/** 五聲音階：一個一個響起來都好聽 */
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]

/** 每一格交給它的東西 */
export interface Moment {
  /** 正在打第幾洞（這個場景的）；大廳是 null */
  hole: number | null
  /** 物理的第幾步、畫面的時間、這一格幾秒 */
  tick: number
  now: number
  dt: number
  /** 每一顆球在哪裡、多快（看不到的是負的） */
  balls: readonly { at: Vector3 }[]
  speeds: readonly number[]
  /** 自己是第幾顆、鏡頭跟著第幾顆 */
  me: number | null
  focus: number
}

export interface Crew {
  view: View
  fx: Fx
  sounds: Sounds
  physics: Physics
  fireworks: Fireworks | null
  punch(force: number): void
  /** 畫面上的一句話。`good`：好消息；`seat`：誰做的，前面會加上名字 */
  say(text: string, good?: boolean, seat?: number): void
}

export class Reactions {
  private readonly crew: Crew
  /** 是哪一張地圖的；換地圖的那幾格，畫面上可能已經是下一張了 */
  private readonly world: World
  private readonly marks: Mark[]
  private readonly crop: Crop | null = null
  private readonly board: Board | null = null
  private readonly tides: Tides | null = null
  private readonly fuse: Fuse | null = null
  private readonly wind: { hole: number; cue: number; at: Vector3; way: Vector3; size: number; reach: number } | null = null
  /** 等一下才發生的事 */
  private later: { at: number; run: (now: number) => void }[] = []
  private readonly lits = new Map<number, Lit[]>()
  private tick = 0
  /** 還沒看過第一眼：已經割掉的稻子不用再倒一次 */
  private fresh = false
  /** 每個人這一桿：打水漂跳了幾下、割了幾叢 */
  private readonly skips = new Map<number, number>()
  private mowed = 0
  /** 被煙火筒射上天的球 */
  private readonly rockets = new Set<number>()
  private readonly wet: boolean[] = []
  private waved = [false, false]
  private readonly spare = { a: new Vector3(), b: new Vector3(), d: new Vector3() }
  private calm = 0

  constructor(crew: Crew) {
    this.crew = crew
    const { view } = crew
    const world = (this.world = view.world!)
    const { head } = world
    this.marks = head.marks
    const field = head.holes.findIndex((h) => h.crop)
    if (field >= 0) this.crop = new Crop(field, head.holes[field].crop!, world.trees.filter((t) => t.name.startsWith('crop')).map((t) => t.geometry))
    const led = this.marks.find((m) => m.kind === 'led')
    if (led) {
      this.board = new Board(view.uniforms, led)
      view.scene.add(this.board.mesh)
    }
    if (this.marks.some((m) => m.kind === 'sea')) this.tides = new Tides(view.uniforms, head)
    const fuse = this.marks.find((m) => m.kind === 'fuse')
    if (fuse) this.fuse = new Fuse(head, fuse)
    const wind = this.marks.find((m) => m.kind === 'wind')
    if (wind) {
      const hole = wind.hole ?? 0
      this.wind = { hole, cue: cueOf(head, hole, 'roar'), at: new Vector3(...wind.at), way: new Vector3(...wind.face!).normalize(), size: wind.size ?? 10, reach: wind.reach ?? 3 }
    }
  }

  dispose() {
    this.later = []
    // 在水裡的時候換地圖：下一張可能沒有水，聲音要先恢復
    this.crew.sounds.muffle(false)
    if (this.board) {
      this.crew.view.scene.remove(this.board.mesh)
      this.board.dispose()
    }
  }

  /** 換一洞 */
  open() {
    this.later = []
    this.fresh = false
    this.skips.clear()
    this.rockets.clear()
    this.mowed = 0
    this.board?.show(null)
  }

  private readonly ask = (hole: number): Lit[] => {
    const l = this.lits.get(hole) ?? []
    this.lits.set(hole, l)
    return this.crew.physics.lit(hole, this.tick, l)
  }

  private after(secs: number, now: number, run: (now: number) => void) {
    this.later.push({ at: now + secs, run })
  }

  /** 第幾洞的第幾個機關在哪裡 */
  private place(hole: number, index: number, out: Vector3): Vector3 {
    const m = this.crew.view.world!.movers.find((v) => v.hole === hole && v.index === index)
    return m ? out.set(...m.light) : out
  }

  // ── 碰到開關 ──
  cue(e: GolfEvent, hole: number, me: boolean, now: number) {
    const cue = this.crew.view.world!.head.holes[hole]?.cues?.[e.other]
    if (!cue?.fx) return
    const spot = new Vector3(...cue.at)
    const size = cue.size ?? 0
    const { fx, sounds, say, punch } = this.crew
    const gain = me ? 1 : 0.6
    switch (cue.fx) {
      case 'panel': {
        fx.burst(Look.Star, spot, 6, { up: 0.6, out: 1.2, size: 0.6, life: 0.4, color: GOLD, fall: 0 }, now)
        fx.burst(Look.Paper, spot, 26, { up: 1.8, out: 1.7, size: 0.1, life: 1.7, color: PARTY, fall: 3.4 }, now)
        sounds.extra('panel', gain, spot)
        const cues = this.crew.view.world!.head.holes[hole].cues!
        const open = new Set(this.ask(hole).flatMap((l, i) => (l.count > 0 && cues[i]?.fx === 'panel' ? [cues[i].size ?? 0] : [])))
        open.add(size)
        const made = LINES.filter((l) => l.includes(size) && l.every((k) => open.has(k))).length
        sounds.note(SCALE[Math.min(SCALE.length - 1, open.size - 1 + made * 3)], 0.8 * gain, spot, 'chime')
        if (open.size === 9) say('九宮格全中！', true)
        else if (made > 0) say(made > 1 ? '兩條線一起連成！' : '三個連成一線！', true)
        else if (me) say(size === 5 ? '打中 5 號，滑道直達洞口！' : `打中 ${size} 號`, size === 5)
        break
      }
      case 'domino':
        for (let i = 0; i < size; i++) {
          this.after(0.3 * i + 0.42, now, (t) => {
            this.place(hole, i, this.spare.a)
            sounds.note(-i * 0.35, 0.95, this.spare.a, 'tile')
            this.spare.a.y -= 1.2
            fx.burst(Look.Puff, this.spare.a, 9, { up: 0.5, out: 1.6, size: 0.34, life: 0.6, color: DUST, alpha: 0.4, fall: 0.4, spread: 1.6 }, t)
          })
        }
        break
      case 'sheep':
        sounds.note([0, -2, 1, 3][size % 4], gain, spot, 'sheep')
        fx.burst(Look.Puff, spot, 7, { up: 1.1, out: 0.9, size: 0.17, life: 0.7, color: WOOL, alpha: 0.85, fall: 0.8, spread: 0.5 }, now)
        break
      case 'moon': {
        // 沒有多翻半圈：平的那一面都朝下（陰筊）；都多翻了半圈：平的都朝上（笑筊）
        const k = luck(e.tick)
        for (const i of [0, 1]) {
          this.after(1.03 + 0.07 * i, now, (t) => {
            this.place(hole, i, this.spare.a)
            this.spare.a.y -= 1.1
            sounds.extra('block', 0.95, this.spare.a)
            fx.burst(Look.Puff, this.spare.a, 8, { up: 0.4, out: 1.3, size: 0.26, life: 0.5, color: DUST, alpha: 0.45, fall: 0.3, spread: 1.0 }, t)
          })
        }
        this.after(1.2, now, () => {
          if (k === 1 || k === 2) {
            say('聖筊！中門打開了', true)
            sounds.extra('door', 0.9, spot)
            sounds.note(7, 0.6, spot, 'chime')
          } else say(k === 0 ? '陰筊，再擲一次' : '笑筊，再擲一次')
        })
        break
      }
      case 'lily':
        spot.y = cue.at[1] - 0.18
        fx.add(Look.Ring, spot, this.spare.a.set(0, 0, 0), 1.7, 0.9, FOAM[0], 0.45, 0, now)
        fx.burst(Look.Puff, spot, 4, { up: 1.2, out: 0.7, size: 0.10, life: 0.9, color: PETAL, alpha: 0.9, fall: 1.4, spread: 0.7 }, now)
        sounds.note(SCALE[size % 8], 0.42 * gain, spot, 'lily')
        break
      case 'tiger':
        sounds.extra('tiger', gain, spot)
        if (me) say('掉進虎口，等一下就被吐回來')
        this.after(0.85, now, (t) => {
          fx.burst(Look.Puff, spot, 16, { up: 0.8, out: 1.0, size: 0.4, life: 0.7, color: WHITE, alpha: 0.6, fall: 0 }, t)
        })
        break
      case 'pass':
      case 'speeding': {
        const kmh = Math.round(e.force * KMH)
        const state = cue.fx === 'pass' ? 'pass' : size === 1 ? 'fast' : 'slow'
        this.board?.show(state, kmh, now)
        if (state === 'pass') {
          sounds.note(12, 0.8, spot, 'chime')
          sounds.extra('gate', 0.8, spot)
        } else {
          // 閃光燈
          const eye = this.board ? this.board.mesh.position : spot
          fx.add(Look.Star, eye, this.spare.a.set(0, 0, 0), 7, 0.28, c(2.4, 2.5, 2.8), 1, 0, now)
          fx.add(Look.Star, eye, this.spare.a, 3.2, 0.5, c(1.8, 1.9, 2.2), 1, 0, now + 0.12)
          sounds.extra('shutter', 1, eye)
        }
        if (me) say(state === 'pass' ? `時速 ${kmh}，剛剛好，請進雪隧` : state === 'fast' ? `時速 ${kmh}，超速！罰你繞濱海公路` : `時速 ${kmh}，龜速車！罰你繞濱海公路`, state === 'pass')
        break
      }
      case 'sea':
        sounds.extra('sea', 1, spot)
        punch(2.5)
        if (me) say('海水分開了，趁合起來之前滾過去', true)
        break
      case 'pearl':
        sounds.extra('clam', gain, spot)
        this.bubble(spot, 16, 0.5, now)
        this.after(1.0, now, (t) => {
          this.bubble(spot, 34, 0.9, t)
          sounds.extra('bubble', gain, spot)
          if (me) say('大硨磲貝把你吐過珊瑚礁了', true)
        })
        break
      case 'roar': {
        const lion = this.marks.find((m) => m.kind === 'lion')
        const mouth = lion ? new Vector3(...lion.at) : spot
        const way = lion?.face ? new Vector3(...lion.face) : new Vector3(0, 0, 1)
        sounds.extra('roar', 1, mouth)
        punch(6)
        for (let i = 0; i < 4; i++) {
          this.after(0.12 + i * 0.16, now, (t) => {
            fx.burst(Look.Puff, mouth, 12, { up: 0.3, out: 1.6, size: 0.5, life: 0.9, color: [DUST, WHITE], alpha: 0.4, fall: -0.2, way: way.clone().multiplyScalar(7), spread: 0.4 }, t)
            fx.burst(Look.Streak, mouth, 10, { up: 0.6, out: 2.6, size: 1.6, life: 0.6, color: GUST, alpha: 0.5, fall: 0, way: way.clone().multiplyScalar(9), spread: 0.7 }, t)
          })
        }
        say(`敲醒風獅爺了，順風 ${size} 秒！`, true, e.seat)
        break
      }
      case 'fuse':
        sounds.extra('match', 1, spot)
        fx.burst(Look.Flame, this.fuse?.spark(0) ?? spot, 10, { up: 1.0, out: 0.5, size: 0.35, life: 0.5, color: HOT, alpha: 0.9, fall: 0 }, now)
        say(`點火了！${Math.round(size)} 秒內滾進煙火筒`, true)
        break
      case 'mini':
        sounds.extra('match', 0.9, spot)
        if (me) say(`煙火筒 ${Math.round(size)} 秒後發射`, true)
        break
    }
  }

  // ── 打擊 ──
  shot(seat: number, at: Vector3, force: number, now: number) {
    this.skips.set(seat, 0)
    this.mowed = 0
    this.rockets.delete(seat)
    this.glow(at, 0.45 + force / 12, now)
  }

  /** 撞到牆、柱子、別人 */
  hit(at: Vector3, force: number, now: number) {
    if (force > 0.9) this.glow(at, 0.25 + force / 8, now)
  }

  /** 藍眼淚的水面被碰了一下：亮一圈出去 */
  private glow(at: Vector3, power: number, now: number) {
    const { tears } = this.crew.view
    if (tears?.holds(at)) tears.wave(at, power, now)
  }

  /** 掉進水裡的原因；回傳 true 就不用再說「放回原位」 */
  lost(at: Vector3, hole: number): boolean {
    const w = this.wind
    if (!w || hole !== w.hole || this.awake(hole)) return false
    const v = (at.x - w.at.x) * w.way.x + (at.z - w.at.z) * w.way.z
    if (v < -1.5 || v > w.size + 1.5) return false
    this.crew.say('被逆風吹下海了，先去敲醒風獅爺')
    return true
  }

  /** 藍眼淚、火花從底下照上來：球才不會黑成一團 */
  shine(at: Vector3, light: Light) {
    const { sparks, sparkArea, sparkColor } = this.crew.view.uniforms
    const { x, y, z, w } = sparkArea.value
    if (w <= 0 || Math.hypot(at.x - x, at.y - y, at.z - z) > w) return
    let sum = 0
    for (const s of sparks.value) if (s.w > 0) sum += s.w / (0.55 + 3.2 * ((s.x - at.x) ** 2 + (s.y - at.y) ** 2 + (s.z - at.z) ** 2))
    if (sum <= 0.01) return
    sum = Math.min(1.5, sum)
    const c = sparkColor.value
    // 混一點白：純藍光照在紅球上，看起來還是黑的
    const tint = [c.x * 0.45 + 0.42, c.y * 0.45 + 0.42, c.z * 0.45 + 0.42]
    for (let k = 0; k < 3; k++) {
      light.down[k] += tint[k] * sum * 0.95
      light.up[k] += tint[k] * sum * 0.34
    }
  }

  /** 停下來了：這一桿的成果 */
  rest(seat: number, hole: number, me: boolean) {
    const n = this.skips.get(seat) ?? 0
    this.skips.set(seat, 0)
    if (!me) return
    if (n >= 3) this.crew.say(`打水漂 ${n} 下！`, true)
    if (this.crop?.hole === hole && this.mowed >= 12) this.crew.say(`割了 ${this.mowed} 叢稻子`)
    this.mowed = 0
  }

  /** 進洞的時候多說一句 */
  cup(hole: number, me: boolean) {
    const cues = this.crew.view.world!.head.holes[hole]?.cues
    if (me && cues?.some((q) => q.fx === 'domino')) this.crew.say('胡了！', true)
  }

  /** 彈起來：打水漂、落石坡上的木樁。回傳 true 就不用再畫一般的火花 */
  kick(e: GolfEvent, at: Vector3, me: boolean, now: number): boolean {
    if (e.other !== Mat.Lake) return false
    const { fx, sounds } = this.crew
    const n = (this.skips.get(e.seat) ?? 0) + 1
    this.skips.set(e.seat, n)
    const low = this.spare.b.copy(at).setY(at.y - 0.07)
    fx.add(Look.Ring, low, this.spare.a.set(0, 0, 0), 1.0, 0.9, FOAM[0], 0.75, 0, now)
    fx.add(Look.Ring, low, this.spare.a, 1.7, 1.5, FOAM[0], 0.4, 0, now)
    fx.burst(Look.Drop, low, 14, { up: 2.0, out: 1.1, size: 0.05, life: 0.55, color: FOAM, alpha: 0.9, fall: 9.8, spread: 0.1 }, now)
    sounds.note(SCALE[Math.min(SCALE.length - 1, n - 1)], me ? 0.9 : 0.5, at, 'skip')
    return true
  }

  /** 從機關裡射出去；回傳 true 就不用再畫一般的煙 */
  leave(seat: number, hole: number, at: Vector3, now: number): boolean {
    if (this.fuse && hole === this.fuse.hole) {
      this.rockets.add(seat)
      this.fire(now)
      return true
    }
    return this.wet[seat] === true && this.bubble(at, 14, 0.5, now)
  }

  private fired = -9

  /** 煙火筒開火 */
  private fire(now: number) {
    const f = this.fuse!
    if (now - this.fired < 0.6) return
    this.fired = now
    const { fx, sounds, punch } = this.crew
    const at = this.spare.b.copy(f.drum).setY(f.drum.y + 0.3)
    sounds.extra('launch', 2.2, at)
    sounds.extra('party', 1, at)
    punch(8)
    fx.burst(Look.Flame, at, 26, { up: 5.5, out: 2.0, size: 1.1, life: 0.5, color: HOT, alpha: 0.95, fall: 0, spread: 1.6 }, now)
    fx.burst(Look.Smoke, at, 22, { up: 1.6, out: 3.2, size: 1.5, life: 2.6, color: c(0.62, 0.60, 0.66), alpha: 0.42, fall: -0.1, spread: 2.6 }, now)
    fx.burst(Look.Spark, at, 70, { up: 12, out: 5.5, size: 0.24, life: 1.1, color: GOLD, alpha: 1, fall: 7, spread: 2.0 }, now)
  }

  private bubble(at: Vector3, n: number, spread: number, now: number): true {
    this.crew.fx.burst(Look.Drop, at, n, { up: 1.1, out: 0.5, size: 0.06, life: 1.5, color: BUBBLE, alpha: 0.5, fall: -0.9, spread }, now)
    return true
  }

  // ── 每一格 ──
  update(m: Moment) {
    const { now, dt } = m
    const { view, physics } = this.crew
    if (view.world !== this.world) return
    this.tick = m.tick
    for (let i = this.later.length - 1; i >= 0; i--) {
      if (now < this.later[i].at) continue
      this.later.splice(i, 1)[0].run(now)
    }
    if (this.crop) {
      const here = m.hole === this.crop.hole
      const cut = this.crop.update(here ? physics.mown() : [], now, this.fresh && here)
      const mine = m.me === null ? null : m.balls[m.me]
      if (mine) for (const at of cut) if (Math.hypot(at.x - mine.at.x, at.z - mine.at.z) < 0.9) this.mowed++
      if (cut.length > 0) this.reap(cut, now)
    }
    this.board?.update(now)
    if (this.tides) {
      this.tides.update(this.ask, m.tick)
      this.spray(now, dt)
    }
    if (this.wind) this.gust(m)
    if (this.fuse) this.smoulder(m)
    const { lagoon, tears } = view
    if (lagoon) this.dive(m, lagoon)
    if (tears) {
      const cam = view.camera.position
      const near = this.fuse && cam.distanceToSquared(this.fuse.drum) < cam.distanceToSquared(tears.at)
      if (!near) tears.update(m.balls, m.speeds, m.focus, now)
    }
    this.fresh = true
  }

  /** 剛割下來的稻草 */
  private reap(cut: Vector3[], now: number) {
    const { fx, sounds } = this.crew
    for (const at of cut.slice(0, 14)) {
      fx.burst(Look.Paper, this.spare.a.copy(at).setY(at.y + 0.35), 2, { up: 1.5, out: 0.9, size: 0.11, life: 0.9, color: STRAW, alpha: 1, fall: 3.6, spread: 0.3 }, now)
    }
    sounds.extra('mow', Math.min(0.8, 0.35 + cut.length * 0.06), cut[0])
  }

  /** 分開的海：頂上飛起來的水花、合起來的時候一整排浪 */
  private spray(now: number, dt: number) {
    const { fx, sounds, view } = this.crew
    const { a, b } = this.spare
    const few = view.quality === 'low' ? 0.5 : 1
    this.tides!.parts.forEach((p, i) => {
      const open = p.on >= 0 && p.off < p.back
      const closing = open && p.off > 0
      if (closing && !this.waved[i]) sounds.extra('close', 1, a.copy(p.at).addScaledVector(p.way, p.size / 2))
      this.waved[i] = closing
      if (!open || a.copy(p.at).addScaledVector(p.way, p.size / 2).distanceToSquared(view.camera.position) > 50 * 50) return
      // 剛分開和快合起來的時候最多
      const rush = p.on < 1.2 ? 260 : closing ? 330 : 34
      for (let n = rush * dt * few; n > 0; n--) {
        if (Math.random() > n) break
        const front = Math.min(p.size - 1.2, p.on * 26)
        const v = p.on < 1.2 ? front - Math.random() * 3 : 1.2 + Math.random() * (p.size - 2.4)
        if (v < 1.2) continue
        const side = Math.random() < 0.5 ? -1 : 1
        const wide = closing ? 2.2 * Math.random() : 2.25 + Math.random() * 0.5
        const high = closing ? 0.1 + 0.9 * Math.random() : 1.0 + Math.random() * 0.25
        a.set(p.at.x + p.way.x * v - p.way.z * side * wide, p.at.y + high, p.at.z + p.way.z * v + p.way.x * side * wide)
        const out = closing ? -1 : 0.8
        b.set(-p.way.z * side * out + (Math.random() - 0.5), 0.8 + Math.random() * (rush > 100 ? 2.2 : 0.9), p.way.x * side * out + (Math.random() - 0.5))
        if (Math.random() < 0.55) fx.add(Look.Drop, a, b, 0.05 + Math.random() * 0.05, 0.8, FOAM[0], 0.85, 8, now)
        else fx.add(Look.Puff, a, b, 0.35 + Math.random() * 0.4, 0.9, FOAM[0], 0.22, 1.2, now)
      }
    })
  }

  /** 風獅爺醒著：順風。大廳裡（`hole` 是 null）一次只醒 8 秒 */
  private awake(hole: number | null): boolean {
    const w = this.wind!
    const lit = this.ask(w.hole)[w.cue]
    const t = this.tick / HZ
    return !!lit && lit.count > 0 && t - lit.from / HZ > 0.8 && t - lit.last / HZ < (hole === w.hole ? 20 : 8)
  }

  /** 海峽上的風：風獅爺睡著的時候迎面吹過來，醒了就往前推 */
  private gust(m: Moment) {
    const w = this.wind!
    const { fx, view } = this.crew
    const { a, b } = this.spare
    if (a.copy(w.at).addScaledVector(w.way, w.size / 2).distanceToSquared(view.camera.position) > 60 * 60) return
    const awake = this.awake(m.hole)
    const dir = awake ? 1 : -1
    for (let n = 46 * m.dt * (view.quality === 'low' ? 0.5 : 1); n > 0; n--) {
      if (Math.random() > n) break
      const v = Math.random() * (w.size + 3) - 1
      const side = (Math.random() * 2 - 1) * (w.reach + 1.2)
      a.set(w.at.x + w.way.x * v - w.way.z * side, w.at.y + 0.1 + Math.random() * 2.8, w.at.z + w.way.z * v + w.way.x * side)
      const fast = (awake ? 9 : 7) + Math.random() * 3
      b.set(w.way.x * fast * dir, 0.15 + (Math.random() - 0.5) * 0.4, w.way.z * fast * dir)
      fx.add(Look.Streak, a, b, 1.3 + Math.random() * 1.2, 0.65, GUST[awake ? 0 : 1], awake ? 0.34 : 0.26, 0, m.now)
    }
  }

  /** 燒著的引線、被射上天的球 */
  private smoulder(m: Moment) {
    const f = this.fuse!
    const { fx, sounds, view, fireworks, physics } = this.crew
    const { a, b } = this.spare
    const lit = this.ask(f.hole)[f.cue]
    const t = lit && lit.count > 0 ? (m.tick - lit.from) / HZ : -1
    const at = f.spark(t)
    if (at) {
      const beat = 0.75 + 0.25 * Math.sin(m.now * 31) * Math.sin(m.now * 17)
      f.light(view.uniforms, 0.55 * beat)
      for (let n = 95 * m.dt * (view.quality === 'low' ? 0.5 : 1); n > 0; n--) {
        if (Math.random() > n) break
        a.copy(at).setY(at.y + 0.05)
        b.set((Math.random() - 0.5) * 2.6, 0.7 + Math.random() * 2.2, (Math.random() - 0.5) * 2.6)
        if (Math.random() < 0.8) fx.add(Look.Spark, a, b, 0.10, 0.42, HOT[Math.random() < 0.5 ? 0 : 1], 1, 6, m.now)
        else fx.add(Look.Smoke, a, b.multiplyScalar(0.2), 0.26, 1.5, c(0.7, 0.7, 0.74), 0.22, -0.25, m.now)
      }
      if (Math.floor(t * 4) !== Math.floor((t - m.dt) * 4)) sounds.extra('fizz', 0.55, at)
      // 快燒完了：最後三秒一秒響一聲
      const left = f.burn - t
      if (m.hole === f.hole && left < 3 && Math.floor(left) !== Math.floor(left + m.dt)) sounds.tick()
    } else {
      const cam = view.camera.position
      if (!view.tears || cam.distanceToSquared(f.drum) < cam.distanceToSquared(view.tears.at)) for (const s of view.uniforms.sparks.value) s.w = 0
      // 時間到了：筒子裡沒有球也照樣發射
      if (t >= f.burn && t - m.dt < f.burn) this.fire(m.now)
    }
    for (const seat of this.rockets) {
      physics.position(seat, a)
      physics.velocity(seat, b)
      if (physics.phase(seat) !== Phase.Live || physics.on(seat) !== Mat.Air) {
        if (m.now - this.fired > 0.4) this.rockets.delete(seat)
        continue
      }
      for (let n = 260 * m.dt * (view.quality === 'low' ? 0.4 : 1); n > 0; n--) {
        if (Math.random() > n) break
        // 這一格飛過的那一小段都撒一點，才不會一格一團
        const { d } = this.spare
        const from = d.copy(a).addScaledVector(b, -Math.random() * m.dt).clone()
        fx.add(Look.Spark, from, d.set((Math.random() - 0.5) * 2.4 - b.x * 0.06, 0.4 - Math.random() * 1.6, (Math.random() - 0.5) * 2.4 - b.z * 0.06), 0.05 + Math.random() * 0.07, 0.5 + Math.random() * 0.6, GOLD[Math.random() < 0.5 ? 0 : 1], 1, 3, m.now)
      }
      // 飛到最高的地方，前面炸開一朵煙火
      if (b.y <= 0.6) {
        this.rockets.delete(seat)
        const back = a.clone().addScaledVector(f.way, 9).setY(a.y + 3.5)
        fireworks?.pop(back, seat * 3 + 5, view.camera.position, fx, m.now, view.quality === 'low')
        sounds.extra('firework', 2, back)
      }
    }
  }

  /** 潟湖：噗通掉下去、一路冒泡泡 */
  private dive(m: Moment, lagoon: NonNullable<View['lagoon']>) {
    const { fx, sounds, view } = this.crew
    const { a } = this.spare
    m.balls.forEach((b, i) => {
      const speed = m.speeds[i] ?? -1
      const wet = speed >= 0 && lagoon.holds(b.at)
      if (wet !== this.wet[i] && this.wet[i] !== undefined && speed > 0.8) {
        a.copy(b.at).setY(lagoon.level + 0.02)
        fx.burst(Look.Drop, a, 24, { up: 3.0, out: 1.4, size: 0.07, life: 0.8, color: FOAM, alpha: 0.9, fall: 9.8, spread: 0.15 }, m.now)
        fx.add(Look.Ring, a, this.spare.b.set(0, 0, 0), 1.2, 1.1, FOAM[0], 0.7, 0, m.now)
        fx.add(Look.Ring, a, this.spare.b, 0.8, 1.6, FOAM[0], 0.5, 0, m.now)
        if (wet) {
          sounds.splash(a, i === m.focus)
          this.bubble(a.setY(lagoon.level - 0.3), 26, 0.4, m.now)
        }
      }
      this.wet[i] = wet
      if (wet && speed > 0.4 && Math.random() < m.dt * (4 + speed * 5)) {
        fx.add(Look.Drop, b.at, a.set((Math.random() - 0.5) * 0.3, 0.6 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3), 0.035 + Math.random() * 0.035, 1.6, BUBBLE, 0.5, -0.8, m.now)
      }
    })
    // 大硨磲貝自己偶爾也冒幾顆泡泡
    if (m.now > this.calm) {
      this.calm = m.now + 2.4 + Math.random() * 2
      const clam = this.marks.find((q) => q.kind === 'clam')
      if (clam && a.set(...clam.at).distanceToSquared(view.camera.position) < 40 * 40) this.bubble(a, 5, 0.6, m.now)
    }
    sounds.muffle(lagoon.holds(view.camera.position))
  }
}

/** 測速看板：平常寫著限速，有球過去就顯示時速 */
class Board {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>
  private readonly pen: CanvasRenderingContext2D
  private readonly map: CanvasTexture
  private until = 0

  constructor(u: View['uniforms'], mark: Mark) {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 128
    this.pen = canvas.getContext('2d')!
    this.map = new CanvasTexture(canvas)
    this.map.colorSpace = SRGBColorSpace
    const wide = mark.size ?? 2.5
    const face = new Vector3(...(mark.face ?? [0, 0, 1])).normalize()
    this.mesh = new Mesh(
      new PlaneGeometry(wide, wide / 4),
      new ShaderMaterial({
        glslVersion: GLSL3,
        uniforms: { ...u, sheet: { value: this.map } } as Record<string, IUniform>,
        vertexShader: 'out vec2 vUv; out vec3 vPos; void main() { vUv = uv; vec4 p = modelMatrix * vec4(position, 1.0); vPos = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
        fragmentShader: `precision highp float; in vec2 vUv; in vec3 vPos; uniform sampler2D sheet; out vec4 outColor;
${COMMON}
void main() {
  // 一顆一顆的燈
  vec2 g = fract(vUv * vec2(128.0, 32.0)) - 0.5;
  float dot_ = mix(1.0, 1.0 - smoothstep(0.30, 0.46, length(g)), 0.75 * (1.0 - smoothstep(0.25, 0.6, fwidth(vUv.x) * 128.0)));
  vec3 lamp = texture(sheet, vUv).rgb;
  outColor = vec4(haze(vec3(0.012, 0.014, 0.018) + lamp * dot_ * 2.6, vPos), 1.0);
}`,
      }),
    )
    this.mesh.position.set(...mark.at).addScaledVector(face, 0.012)
    this.mesh.rotation.y = Math.atan2(face.x, face.z)
    this.show(null)
  }

  show(state: 'pass' | 'fast' | 'slow' | null, kmh = 0, now = 0) {
    const g = this.pen
    g.fillStyle = '#000'
    g.fillRect(0, 0, 512, 128)
    g.textBaseline = 'middle'
    g.textAlign = 'center'
    const [text, color] = state === null ? ['限速 70–99', '#ffb52e'] : state === 'pass' ? [`${kmh} 請通過`, '#39ff7a'] : state === 'fast' ? [`${kmh} 超速！`, '#ff3b30'] : [`${kmh} 龜速！`, '#ff8a1e']
    g.fillStyle = color
    g.font = '900 88px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif'
    g.fillText(text, 256, 68, 490)
    this.map.needsUpdate = true
    this.until = state ? now + 5 : 0
  }

  update(now: number) {
    if (this.until > 0 && now > this.until) this.show(null)
  }

  dispose() {
    this.map.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
