/**
 * 別人的滑鼠。箭頭是那個人的顏色，全部畫在同一張畫布上，來一千個人也只有一層；名牌是蓋在上面的 DOM。
 *
 * 人少的時候每個箭頭都掛名牌。人一多，名牌會把整張桌面蓋住：箭頭縮小，名牌只留自己滑鼠旁邊的幾個人。
 */

import { UNIT } from './board'
import type { Camera } from './camera'
import type { Look, Rgb } from './painter'
import type { Person } from './table'

/** 24 × 24 的箭頭，尖端在左上角 */
const ARROW = 'M3.2 2.4 20.6 10.7c1 .5.9 1.9-.2 2.2l-7 1.9a1.2 1.2 0 0 0-.8.7l-2.9 6.7c-.4 1-1.9.9-2.2-.2L1.6 4c-.3-1.1.7-2.1 1.6-1.6Z'
/** 一格的大小（CSS 像素），四周留給影子；尖端在格子裡的哪裡 */
const CELL = 34
const PAD = 4
const TIP = PAD + 2
/** 這麼久沒動就淡掉 */
const IDLE_MS = 6000
const FAINT = 0.38
/** 一塊名牌要配這麼大的畫面（平方像素）。人比放得下的多就算擠：電腦大約 16 個，手機 6 個 */
const ROOM = 60_000
const FEW = { least: 6, most: 16 }
/** 人多的時候：離自己的滑鼠多近的才掛名牌、最多幾個 */
const NEAR = { reach: 90, most: 3 }
/** 從名單點過去看的人，名牌多留多久 */
const SPOT_MS = 5000

type Arrow = { alpha: number; size: number; seen: number }
type Tag = { root: HTMLElement; name: string; color: number }
type Seen = { person: Person; x: number; y: number }

const css = (color: Rgb, alpha = 1) => `rgb(${color.map((v) => Math.round(v * 255)).join(' ')} / ${alpha})`

export class Cursors {
  private readonly layer: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D | null
  private readonly calm: boolean
  private look: { look: Look; inks: number[] } | null = null
  /** 每種顏色一張先畫好的箭頭 */
  private sprites: HTMLCanvasElement[] = []
  private readonly arrows = new Map<number, Arrow>()
  private readonly tags = new Map<number, Tag>()
  private density = 1
  private scale = 1
  private crowded = false
  /** 畫布上有東西，下一格要擦掉 */
  private drawn = false
  private turn = 0
  private spot = { id: 0, until: 0 }

  /** `calm`：減少動態效果，大小和深淺直接換 */
  constructor(layer: HTMLElement, calm: boolean) {
    this.layer = layer
    this.calm = calm
    this.canvas = document.createElement('canvas')
    this.ctx = this.canvas.getContext('2d')
    layer.append(this.canvas)
  }

  resize(width: number, height: number, density: number) {
    this.canvas.width = Math.round(width * density)
    this.canvas.height = Math.round(height * density)
    if (density === this.density) return
    this.density = density
    this.sprites = []
  }

  setLook(look: Look, inks: number[]) {
    this.look = { look, inks }
    this.sprites = []
  }

  /** 特別看一下這個人：人再多也掛上他的名牌 */
  pointOut(id: number, now: number) {
    this.spot = { id, until: now + SPOT_MS }
  }

  /** `own` 是自己的滑鼠在畫面的哪裡；回傳還有沒有東西在變 */
  update(people: Map<number, Person>, me: number, camera: Camera, own: [number, number] | null, now: number, dt: number): boolean {
    const all: Seen[] = []
    for (const person of people.values()) {
      if (person.id === me || !person.here) continue
      const [x, y] = camera.toScreen(person.x / UNIT, person.y / UNIT)
      if (x > -CELL && y > -CELL && x < camera.width + CELL && y < camera.height + CELL) all.push({ person, x, y })
    }
    // 一個人拼的時候什麼都不用做
    if (!all.length && !this.drawn) return false

    const few = Math.max(FEW.least, Math.min(FEW.most, Math.round((camera.width * camera.height) / ROOM)))
    // 多兩個、少兩個才切換，不會閃來閃去
    this.crowded = all.length > few + (this.crowded ? -2 : 2)
    const k = this.calm ? 1 : 1 - Math.exp(-dt / 80)
    let busy = false
    const ease = (from: number, to: number) => {
      const next = from + (to - from) * k
      if (Math.abs(to - next) < 0.008) return to
      busy = true
      return next
    }
    this.scale = ease(this.scale, this.crowded ? 1 - 0.42 * Math.min(1, Math.max(0, all.length - few) / (few * 5)) : 1)

    this.turn++
    const { ctx, density } = this
    ctx?.setTransform(density, 0, 0, density, 0, 0)
    ctx?.clearRect(0, 0, camera.width, camera.height)
    for (const { person, x, y } of all) {
      const alpha = !person.hold && now - person.moved > IDLE_MS ? FAINT : 1
      const size = person.hold ? 0.84 : 1
      const arrow = this.arrows.get(person.id) ?? { alpha, size, seen: 0 }
      arrow.alpha = ease(arrow.alpha, alpha)
      arrow.size = ease(arrow.size, size)
      arrow.seen = this.turn
      this.arrows.set(person.id, arrow)
      const sprite = this.sprite(person.color)
      if (!ctx || !sprite) continue
      const f = this.scale * arrow.size
      ctx.globalAlpha = arrow.alpha
      ctx.drawImage(sprite, x - TIP * f, y - TIP * f, CELL * f, CELL * f)
    }
    this.drawn = all.length > 0
    for (const [id, arrow] of this.arrows) if (arrow.seen !== this.turn) this.arrows.delete(id)

    this.hang(this.crowded ? this.chosen(all, own, now) : all)
    return busy
  }

  /** 人多的時候誰掛名牌 */
  private chosen(all: Seen[], own: [number, number] | null, now: number): Seen[] {
    const away = ({ x, y }: Seen) => (own ? Math.hypot(x - own[0], y - own[1]) : Infinity)
    const out = all
      .filter((s) => away(s) < NEAR.reach)
      .sort((a, b) => away(a) - away(b))
      .slice(0, NEAR.most)
    const spot = now < this.spot.until && all.find((s) => s.person.id === this.spot.id)
    if (spot && !out.includes(spot)) out.push(spot)
    return out
  }

  private hang(list: Seen[]) {
    for (const [id, tag] of this.tags) {
      if (list.some((s) => s.person.id === id)) continue
      tag.root.remove()
      this.tags.delete(id)
    }
    for (const { person, x, y } of list) {
      let tag = this.tags.get(person.id)
      if (!tag) {
        tag = { root: document.createElement('span'), name: '', color: -1 }
        tag.root.className = 'jg-tag'
        this.layer.append(tag.root)
        this.tags.set(person.id, tag)
      }
      const { style } = tag.root
      if (person.name !== tag.name) tag.root.textContent = tag.name = person.name
      if (person.color !== tag.color) {
        tag.color = person.color
        style.setProperty('--who', `var(--lot-${person.color + 1})`)
      }
      style.transform = `translate3d(${(x + 13 * this.scale).toFixed(1)}px, ${(y + 16 * this.scale).toFixed(1)}px, 0)`
      style.opacity = (this.arrows.get(person.id)?.alpha ?? 1).toFixed(2)
    }
  }

  private sprite(color: number): HTMLCanvasElement | null {
    if (this.sprites[color]) return this.sprites[color]
    if (!this.look) return null
    const { look, inks } = this.look
    const { density } = this
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = Math.ceil(CELL * density)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const arrow = new Path2D(ARROW)
    ctx.scale(density, density)
    ctx.translate(PAD, PAD)
    ctx.lineWidth = 1.8
    ctx.lineJoin = 'round'
    ctx.strokeStyle = css(look.tip)
    ctx.fillStyle = `#${(inks[color] ?? 0).toString(16).padStart(6, '0')}`
    // 影子的尺寸不跟著 scale 走
    ctx.shadowColor = css(look.shade, look.dark)
    ctx.shadowBlur = 3.5 * density
    ctx.shadowOffsetY = density
    ctx.stroke(arrow)
    ctx.shadowColor = 'transparent'
    ctx.fill(arrow)
    ctx.stroke(arrow)
    this.sprites[color] = canvas
    return canvas
  }
}
