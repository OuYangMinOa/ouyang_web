/** 桌面的鏡頭：平移、縮放、滑過去。座標：桌面用「片」，畫面用 CSS 像素。 */

import type { Lens } from './painter'

export type Rect = [x0: number, y0: number, x1: number, y1: number]
/** 畫面四邊被工具列蓋住多少 */
export type Inset = { top: number; right: number; bottom: number; left: number }

/** 一片在畫面上小於這麼多像素，就看不出是什麼 */
const SMALL = 17

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export class Camera implements Lens {
  x = 0
  y = 0
  zoom = 1
  width = 1
  height = 1
  private readonly size: [number, number]
  private readonly table: Rect
  private inset: Inset = { top: 0, right: 0, bottom: 0, left: 0 }
  private min = 1
  private max = 1
  /** 滾輪：往這個倍率滑，桌面上的那一點一直留在滑鼠底下 */
  private wheel: { zoom: number; sx: number; sy: number; x: number; y: number } | null = null
  private glide: { from: Lens; to: Lens; start: number; ms: number } | null = null
  private speed: [number, number] | null = null
  /** 使用者自己移動過鏡頭；沒有的話視窗變大小就重新對齊 */
  touched = false

  /** `size` 是一片真正的長寬，`table` 是桌面的範圍（片） */
  constructor(size: [number, number], table: Rect) {
    this.size = size
    this.table = table
  }

  /** 畫面上的點在桌面的哪裡 */
  toTable(sx: number, sy: number): [number, number] {
    return [
      this.x + (sx - this.width / 2) / this.zoom / this.size[0],
      this.y + (sy - this.height / 2) / this.zoom / this.size[1],
    ]
  }

  /** 桌面上的點在畫面的哪裡；`lens` 是「假如鏡頭在那裡」 */
  toScreen(x: number, y: number, lens: Lens = this): [number, number] {
    return [
      this.width / 2 + (x - lens.x) * lens.zoom * this.size[0],
      this.height / 2 + (y - lens.y) * lens.zoom * this.size[1],
    ]
  }

  resize(width: number, height: number, inset: Inset) {
    this.width = width
    this.height = height
    this.inset = inset
    this.min = this.fit(this.table).zoom * 0.8
    this.max = Math.max(260, this.min * 3)
    if (this.touched) this.settle()
    else this.show(this.fit(this.table))
  }

  /** 剛好看得到這個範圍的鏡頭 */
  fit([x0, y0, x1, y1]: Rect, pad = 8, inset = this.inset): Lens {
    const { top, right, bottom, left } = inset
    const w = Math.max(80, this.width - left - right - pad * 2)
    const h = Math.max(80, this.height - top - bottom - pad * 2)
    const zoom = Math.min(w / ((x1 - x0) * this.size[0]), h / ((y1 - y0) * this.size[1]))
    return {
      zoom,
      // 工具列蓋住的地方不算，往剩下的中間靠
      x: (x0 + x1) / 2 + (right - left) / 2 / zoom / this.size[0],
      y: (y0 + y1) / 2 + (bottom - top) / 2 / zoom / this.size[1],
    }
  }

  /**
   * 剛打開時適合從哪裡看：整張桌面都看得清楚就是整張；螢幕太小、片數太多的時候推近到底板，
   * 不然一片只有幾個像素，不知道在看什麼。不用推近就是 null
   */
  start(board: Rect): Lens | null {
    const whole = this.fit(this.table)
    if (whole.zoom >= SMALL) return null
    const [x0, y0, x1, y1] = board
    const near = this.fit([x0 - 0.7, y0 - 0.7, x1 + 0.7, y1 + 0.7])
    return near.zoom > whole.zoom * 1.15 ? near : null
  }

  /** 馬上對齊 */
  show(lens: Lens) {
    this.stop()
    const { x, y, zoom } = lens
    Object.assign(this, { x, y, zoom })
  }

  /** 滑過去 */
  flyTo(to: Lens, now: number, ms = 520) {
    this.stop()
    this.touched = true
    this.glide = { from: { x: this.x, y: this.y, zoom: this.zoom }, to, start: now, ms }
  }

  /** 看整張桌面；之後視窗變大小會跟著對齊 */
  home(now: number) {
    this.flyTo(this.fit(this.table), now)
    this.touched = false
  }

  pan(dx: number, dy: number) {
    this.stop()
    this.touched = true
    this.shift(dx, dy)
  }

  private shift(dx: number, dy: number) {
    this.x -= dx / this.zoom / this.size[0]
    this.y -= dy / this.zoom / this.size[1]
    this.settle()
  }

  /** 放開手之後再滑一小段（每毫秒幾像素） */
  fling(vx: number, vy: number) {
    if (Math.hypot(vx, vy) > 0.15) this.speed = [clamp(vx, -3, 3), clamp(vy, -3, 3)]
  }

  zoomBy(factor: number, sx: number, sy: number) {
    const from = this.wheel?.zoom ?? this.glide?.to.zoom ?? this.zoom
    this.stop()
    this.touched = true
    const [x, y] = this.toTable(sx, sy)
    this.wheel = { zoom: clamp(from * factor, this.min, this.max), sx, sy, x, y }
  }

  /** 兩指：手指中間原本在 (sx, sy)、現在在 (tx, ty)，距離變成 `factor` 倍 */
  pinch(factor: number, sx: number, sy: number, tx: number, ty: number) {
    this.stop()
    this.touched = true
    const [x, y] = this.toTable(sx, sy)
    this.anchor(clamp(this.zoom * factor, this.min, this.max), tx, ty, x, y)
  }

  /** 讓桌面的 (x, y) 剛好在畫面的 (sx, sy) */
  private anchor(zoom: number, sx: number, sy: number, x: number, y: number) {
    this.zoom = zoom
    this.x = x - (sx - this.width / 2) / zoom / this.size[0]
    this.y = y - (sy - this.height / 2) / zoom / this.size[1]
    this.settle()
  }

  /** 鏡頭中間留在桌面上，不會整張桌面都滑到畫面外 */
  private settle() {
    const [x0, y0, x1, y1] = this.table
    this.zoom = clamp(this.zoom, this.min, this.max)
    this.x = clamp(this.x, x0, x1)
    this.y = clamp(this.y, y0, y1)
  }

  stop() {
    this.wheel = this.glide = this.speed = null
  }

  /** 往前走 `dt` 毫秒；回傳鏡頭有沒有動 */
  tick(now: number, dt: number): boolean {
    if (this.glide) {
      const { from, to, start, ms } = this.glide
      const u = clamp((now - start) / ms, 0, 1)
      const e = 1 - (1 - u) ** 4
      this.zoom = from.zoom * (to.zoom / from.zoom) ** e
      // 平移跟著縮放的比例走，看起來是一個動作；倍率差不多時就直接平移
      const same = Math.abs(to.zoom / from.zoom - 1) < 0.02
      const s = same ? e : (1 / this.zoom - 1 / from.zoom) / (1 / to.zoom - 1 / from.zoom)
      this.x = from.x + (to.x - from.x) * s
      this.y = from.y + (to.y - from.y) * s
      if (u >= 1) this.glide = null
      return true
    }
    if (this.wheel) {
      const { zoom, sx, sy, x, y } = this.wheel
      const near = Math.abs(zoom / this.zoom - 1) < 0.002
      this.anchor(near ? zoom : this.zoom * (zoom / this.zoom) ** (1 - Math.exp(-dt / 60)), sx, sy, x, y)
      if (near) this.wheel = null
      return true
    }
    if (this.speed) {
      const [vx, vy] = this.speed
      this.shift(vx * dt, vy * dt)
      const slow = Math.exp(-dt / 260)
      this.speed = Math.hypot(vx, vy) * slow > 0.02 ? [vx * slow, vy * slow] : null
      return true
    }
    return false
  }
}
