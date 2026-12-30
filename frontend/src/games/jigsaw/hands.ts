/**
 * 滑鼠、觸控、鍵盤怎麼操作桌面：
 * - 滑鼠：拖拼片；拖空的地方（或按右鍵、中鍵拖）移動桌面；滾輪縮放
 * - 觸控：一指拖拼片或桌面，兩指縮放；手上拿著片的時候，另一隻手指可以移動桌面
 * - 拿著東西靠近畫面邊緣，桌面會自己往那邊捲
 * - 「？」：按 G（或 ?）點在滑鼠的位置，按住 Alt 點也可以；`armed` 的時候（工具列的按鈕）點哪裡就是哪裡，拖還是移動桌面
 */

import type { Camera } from './camera'

type Finger = {
  x: number
  y: number
  /** none：想拿的片拿不起來（在別人手上、斷線了），桌面不要跟著跑 */
  role: 'hold' | 'pan' | 'pinch' | 'none'
  startX: number
  startY: number
  since: number
  touch: boolean
  /** 上一次移動的時間和速度，放開時再滑一小段 */
  last: number
  vx: number
  vy: number
}

export type Grasp = {
  /** 這一點有哪一片；沒有就是 -1 */
  pick: (sx: number, sy: number, touch: boolean) => number
  /** 拿起來，別人正拿著就是 false */
  grab: (piece: number, sx: number, sy: number) => boolean
  drop: (touch: boolean) => void
  putBack: () => void
  /** 滑鼠底下是哪一片（沒拿東西的時候） */
  hover: (piece: number) => void
  /** 手上的東西不見了（別人拿走、斷線）就是 false */
  holding: () => boolean
  /** 看整張桌面 */
  home: () => void
  /** 在這一點點一個「？」 */
  ping: (sx: number, sy: number) => void
  /** 不點「？」了 */
  disarm: () => void
  /** 要重畫 */
  wake: () => void
}

/** 兩根手指幾乎同時下來是要縮放，不是要拿片 */
const PINCH_GRACE = 260
/** 靠近畫面邊緣多少像素開始捲 */
const EDGE = 46
const DOUBLE_TAP = 320
/** 按下去到放開移動不超過幾像素才算點一下 */
const STILL = 10

export class Hands {
  /** 自己的指標在畫面的哪裡（觸控時是拼片的位置，不是手指）；null 是不在桌面上 */
  point: [sx: number, sy: number] | null = null
  private readonly surface: HTMLElement
  private readonly camera: Camera
  private readonly to: Grasp
  private readonly fingers = new Map<number, Finger>()
  /** 觸控時拼片浮在手指上方多少像素，才不會被手指擋住 */
  private rise = 0
  /** 拿起來的時候就在邊緣的話，先不要捲 */
  private edgeReady = false
  private lastTap = { at: 0, x: 0, y: 0 }
  /** 接下來點桌面是要點「？」，不拿片 */
  private armed = false
  private readonly off = new AbortController()

  constructor(surface: HTMLElement, camera: Camera, to: Grasp) {
    this.surface = surface
    this.camera = camera
    this.to = to
    const { signal } = this.off
    surface.addEventListener('pointerdown', this.down, { signal })
    surface.addEventListener('pointermove', this.move, { signal })
    surface.addEventListener('pointerup', this.up, { signal })
    surface.addEventListener('pointercancel', this.up, { signal })
    surface.addEventListener('pointerleave', this.leave, { signal })
    surface.addEventListener('wheel', this.wheel, { signal, passive: false })
    surface.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
    window.addEventListener('keydown', this.key, { signal })
  }

  destroy() {
    this.off.abort()
  }

  arm(on: boolean) {
    this.armed = on
    this.to.hover(-1)
    this.cursor()
    this.to.wake()
  }

  private at(e: { clientX: number; clientY: number }): [number, number] {
    const box = this.surface.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top]
  }

  private holder(): Finger | undefined {
    for (const f of this.fingers.values()) if (f.role === 'hold') return f
  }

  private readonly down = (e: PointerEvent) => {
    const [x, y] = this.at(e)
    const touch = e.pointerType !== 'mouse'
    const now = performance.now()
    if (e.altKey && e.button === 0 && !this.fingers.size) {
      this.to.ping(x, y)
      return
    }
    this.surface.setPointerCapture(e.pointerId)
    const finger: Finger = { x, y, role: 'pan', startX: x, startY: y, since: now, touch, last: now, vx: 0, vy: 0 }
    const held = this.holder()
    if (held && touch) {
      const still = Math.hypot(held.x - held.startX, held.y - held.startY) < STILL
      if (now - held.since < PINCH_GRACE && still) {
        this.to.putBack()
        held.role = 'pan'
      }
    }
    if (!this.holder()) {
      const others = [...this.fingers.values()]
      if (others.length === 1 && touch) {
        others[0].role = finger.role = 'pinch'
      } else if (!others.length && (touch || e.button === 0) && !this.armed) {
        const piece = this.to.pick(x, y, touch)
        if (piece >= 0) finger.role = this.to.grab(piece, x, y) ? 'hold' : 'none'
        if (finger.role === 'hold') {
          this.rise = 0
          this.edgeReady = !this.atEdge(x, y)
        }
      }
    }
    this.fingers.set(e.pointerId, finger)
    this.point = [x, y]
    this.camera.stop()
    this.to.hover(-1)
    this.cursor()
    this.to.wake()
  }

  private readonly move = (e: PointerEvent) => {
    const [x, y] = this.at(e)
    const finger = this.fingers.get(e.pointerId)
    if (!finger) {
      if (e.pointerType !== 'mouse') return
      this.point = [x, y]
      const piece = this.armed ? -1 : this.to.pick(x, y, false)
      this.to.hover(piece)
      this.surface.dataset.over = piece >= 0 ? 'piece' : ''
      this.to.wake()
      return
    }
    const [dx, dy] = [x - finger.x, y - finger.y]
    const now = performance.now()
    if (finger.role === 'pinch') {
      const other = [...this.fingers.values()].find((f) => f !== finger && f.role === 'pinch')
      if (other) {
        const before = Math.hypot(finger.x - other.x, finger.y - other.y)
        const after = Math.hypot(x - other.x, y - other.y)
        this.camera.pinch(after / Math.max(1, before), (finger.x + other.x) / 2, (finger.y + other.y) / 2, (x + other.x) / 2, (y + other.y) / 2)
      }
    } else if (finger.role === 'pan') {
      this.camera.pan(dx, dy)
      const dt = Math.max(1, now - finger.last)
      const k = Math.min(1, dt / 60)
      finger.vx += (dx / dt - finger.vx) * k
      finger.vy += (dy / dt - finger.vy) * k
    }
    finger.last = now
    finger.x = x
    finger.y = y
    if ((finger.role !== 'pan' && finger.role !== 'none') || !finger.touch) this.point = [x, y - (finger.role === 'hold' ? this.rise : 0)]
    this.to.wake()
  }

  private readonly up = (e: PointerEvent) => {
    const finger = this.fingers.get(e.pointerId)
    if (!finger) return
    this.fingers.delete(e.pointerId)
    const now = performance.now()
    const still = Math.hypot(finger.x - finger.startX, finger.y - finger.startY) < STILL
    const tapped = finger.touch && now - finger.since < 250 && still
    if (finger.role === 'hold') {
      if (this.to.holding()) {
        if (tapped) this.to.putBack()
        else this.to.drop(finger.touch)
      }
    } else if (finger.role === 'pinch') {
      // 剩下的那根手指接著平移
      for (const f of this.fingers.values()) if (f.role === 'pinch') Object.assign(f, { role: 'pan', vx: 0, vy: 0, last: now })
    } else if (finger.role === 'pan' && finger.touch && !tapped && !this.fingers.size && now - finger.last < 60) {
      this.camera.fling(finger.vx, finger.vy)
    }
    if (this.armed) {
      if (finger.role === 'pan' && still && e.type === 'pointerup' && !e.button) this.to.ping(finger.x, finger.y)
    } else if (tapped && finger.role !== 'pinch') this.tap(finger.x, finger.y, now)
    if (finger.touch && !this.fingers.size) this.point = null
    this.cursor()
    this.to.wake()
  }

  /** 連點兩下放大；點在拼片上也算，縮小的時候畫面上幾乎都是拼片 */
  private tap(x: number, y: number, now: number) {
    const { lastTap } = this
    if (now - lastTap.at < DOUBLE_TAP && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
      this.camera.zoomBy(2, x, y)
      this.lastTap = { at: 0, x: 0, y: 0 }
    } else {
      this.lastTap = { at: now, x, y }
    }
  }

  private readonly leave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || this.fingers.size) return
    this.point = null
    this.to.hover(-1)
    this.to.wake()
  }

  private readonly wheel = (e: WheelEvent) => {
    e.preventDefault()
    const step = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 240 : 1
    // 觸控板兩指開合時 ctrlKey 是 true，每次的量小很多
    const factor = Math.exp(-Math.max(-240, Math.min(240, e.deltaY * step)) * (e.ctrlKey ? 0.01 : 0.0017))
    this.camera.zoomBy(factor, ...this.at(e))
    this.to.wake()
  }

  private readonly key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if ((e.target as HTMLElement).closest?.('input, textarea, select, [role="dialog"]')) return
    const { camera } = this
    const [cx, cy] = [camera.width / 2, camera.height / 2]
    const push = 90
    const ping = () => !e.repeat && this.point && this.to.ping(...this.point)
    const moves: Record<string, () => void> = {
      g: ping,
      G: ping,
      '?': ping,
      '？': ping,
      '+': () => camera.zoomBy(1.35, cx, cy),
      '=': () => camera.zoomBy(1.35, cx, cy),
      '-': () => camera.zoomBy(1 / 1.35, cx, cy),
      '0': () => this.to.home(),
      ArrowLeft: () => camera.pan(push, 0),
      ArrowRight: () => camera.pan(-push, 0),
      ArrowUp: () => camera.pan(0, push),
      ArrowDown: () => camera.pan(0, -push),
      Escape: () => (this.armed ? this.to.disarm() : this.to.holding() && this.to.putBack()),
    }
    // Mac 開著注音的時候 key 是「ㄕ」，要看按的是哪一個鍵
    const move = moves[e.key] ?? (e.code === 'KeyG' ? ping : undefined)
    if (!move) return
    // 按鈕上的方向鍵、加減號不搶
    if (e.key.startsWith('Arrow') && (e.target as HTMLElement).closest?.('button, a')) return
    move()
    e.preventDefault()
    this.to.wake()
  }

  private cursor() {
    this.surface.dataset.hand = this.holder() ? 'hold' : this.fingers.size ? 'pan' : this.armed ? 'ping' : ''
  }

  private atEdge(x: number, y: number) {
    const { width, height } = this.camera
    return x < EDGE || y < EDGE || x > width - EDGE || y > height - EDGE
  }

  /** 每一格：手指上方的高度、靠近邊緣自己捲。回傳還有沒有在動 */
  tick(dt: number): boolean {
    const held = this.holder()
    if (!held) return false
    if (!this.to.holding()) {
      // 手上的東西被收走了，這根手指改成平移桌面
      held.role = 'pan'
      this.cursor()
      return false
    }
    let busy = false
    if (held.touch) {
      // 片越小越容易被手指擋住，浮得越高
      const goal = Math.min(50, Math.max(16, 60 - this.camera.zoom * 0.4))
      const moved = Math.hypot(held.x - held.startX, held.y - held.startY) > 5 || this.rise > 0
      if (moved && Math.abs(goal - this.rise) > 0.5) {
        this.rise += (goal - this.rise) * (1 - Math.exp(-dt / 70))
        busy = true
      }
    }
    const { width, height } = this.camera
    if (!this.atEdge(held.x, held.y)) this.edgeReady = true
    if (this.edgeReady) {
      const push = (near: number) => Math.max(0, Math.min(1, (EDGE - near) / EDGE)) ** 1.5 * 0.95 * dt
      const dx = push(held.x) - push(width - held.x)
      const dy = push(held.y) - push(height - held.y)
      if (dx || dy) {
        this.camera.pan(dx, dy)
        busy = true
      }
    }
    this.point = [held.x, held.y - this.rise]
    return busy
  }
}
