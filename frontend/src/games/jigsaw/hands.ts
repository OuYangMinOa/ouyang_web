/**
 * 滑鼠、觸控、鍵盤怎麼操作桌面：
 * - 滑鼠：拖拼片；拖空的地方（或按右鍵、中鍵拖）移動桌面；滾輪縮放
 * - 觸控：一指拖拼片或桌面，兩指縮放；手上拿著片的時候，另一隻手指可以移動桌面
 * - 拿著東西靠近畫面邊緣，桌面會自己往那邊捲
 * - 「？」：按 G（或 ?）點在滑鼠的位置，按住 Alt 點也可以；`armed` 的時候（工具列的按鈕）點哪裡就是哪裡，拖還是移動桌面
 * - 選好幾片一起搬：按住 Ctrl（⌘、Shift 也可以）點拼片是加入或拿掉，從空的地方拖是拉一個框；`selecting` 的時候
 *   （工具列的按鈕，給手機用）不用按著，從沒選的片開始拖也是拉框。之後拖其中一片就是全部一起搬，點空的地方就不選了
 */

import type { Camera, Rect } from './camera'

type Finger = {
  x: number
  y: number
  /**
   * none：想拿的片拿不起來（在別人手上、斷線了），桌面不要跟著跑。
   * press：選片的時候按下去了還沒拖，放開就是點一下；box：正在拉框
   */
  role: 'hold' | 'pan' | 'pinch' | 'none' | 'press' | 'box'
  /** 按在哪一片上，-1 是空的地方 */
  piece: number
  /** 按下去的時候按著 Ctrl */
  adding: boolean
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
  /** 拿起來（選起來的其中一片就是全部），別人正拿著就是 false */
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
  /** 這片選起來了 */
  picked: (piece: number) => boolean
  /** 選起來，已經選了就拿掉 */
  toggle: (piece: number) => void
  /** 都不選了；本來就沒選是 false */
  unpick: () => boolean
  /** 框拉好了；`keep` 是 false 就當作沒拉過 */
  boxed: (keep: boolean) => void
  /** 不框選了 */
  leave: () => void
  /** 要重畫 */
  wake: () => void
}

/** 兩根手指幾乎同時下來是要縮放，不是要拿片 */
const PINCH_GRACE = 260
/** 靠近畫面邊緣多少像素開始捲 */
const EDGE = 46
const DOUBLE_TAP = 320
/** 按下去到放開移動不超過幾像素才算點一下；滑鼠比手指穩 */
const STILL = 10
const STEADY = 4

const moved = (f: Finger) => Math.hypot(f.x - f.startX, f.y - f.startY)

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
  /** 框選中（工具列的按鈕） */
  private selecting = false
  /** 現在按著 Ctrl、⌘ 或 Shift */
  private adding = false
  /** 框從桌面的哪裡開始拉（片）：桌面捲動的時候跟著走 */
  private corner: [x: number, y: number] = [0, 0]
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
    window.addEventListener('keydown', this.modifier, { signal })
    window.addEventListener('keyup', this.modifier, { signal })
    window.addEventListener('blur', this.modifier, { signal })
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

  select(on: boolean) {
    this.selecting = on
    if (!on) this.unbox()
    this.cursor()
    this.to.wake()
  }

  /** 正在拉的框（片），沒有就是 null */
  get box(): Rect | null {
    const finger = this.finger('box')
    if (!finger) return null
    const [x0, y0] = this.corner
    const [x1, y1] = this.camera.toTable(finger.x, finger.y)
    return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]
  }

  private at(e: { clientX: number; clientY: number }): [number, number] {
    const box = this.surface.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top]
  }

  private finger(role: Finger['role']): Finger | undefined {
    for (const f of this.fingers.values()) if (f.role === role) return f
  }

  /** 拿起按到的那片 */
  private take(finger: Finger) {
    const { piece, startX, startY } = finger
    finger.role = this.to.grab(piece, startX, startY) ? 'hold' : 'none'
    this.rise = 0
    this.edgeReady = !this.atEdge(startX, startY)
  }

  /** 選片的時候開始拖了：從選起來的片拖就是全部一起搬，不然就是拉框。按著 Ctrl 從別片拖，那片也算進來一起搬 */
  private begin(finger: Finger) {
    const { piece, startX, startY } = finger
    if (piece >= 0 && !this.selecting && !this.to.picked(piece)) this.to.toggle(piece)
    if (piece >= 0 && this.to.picked(piece)) this.take(finger)
    else {
      finger.role = 'box'
      this.corner = this.camera.toTable(startX, startY)
      this.edgeReady = !this.atEdge(startX, startY)
    }
    this.cursor()
  }

  /** 框不拉了 */
  private unbox() {
    const finger = this.finger('box')
    if (!finger) return
    finger.role = 'none'
    this.to.boxed(false)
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
    const adding = e.ctrlKey || e.metaKey || e.shiftKey
    const finger: Finger = { x, y, role: 'pan', piece: -1, adding, startX: x, startY: y, since: now, touch, last: now, vx: 0, vy: 0 }
    const held = this.finger('hold')
    if (held && touch && now - held.since < PINCH_GRACE && moved(held) < STILL) {
      this.to.putBack()
      held.role = 'pan'
    }
    if (!this.finger('hold')) {
      const others = [...this.fingers.values()]
      if (others.length === 1 && touch) {
        this.unbox()
        others[0].role = finger.role = 'pinch'
      } else if (!others.length && (touch || e.button === 0) && !this.armed) {
        const piece = (finger.piece = this.to.pick(x, y, touch))
        if (this.selecting || adding) finger.role = 'press'
        else if (piece >= 0) {
          if (!this.to.picked(piece)) this.to.unpick()
          this.take(finger)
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
      this.surface.dataset.over = piece < 0 ? '' : this.to.picked(piece) ? 'picked' : 'piece'
      this.setAdding(e.ctrlKey || e.metaKey || e.shiftKey)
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
    if (finger.role === 'press' && moved(finger) > (finger.touch ? STILL : STEADY)) this.begin(finger)
    if ((finger.role !== 'pan' && finger.role !== 'none') || !finger.touch) this.point = [x, y - (finger.role === 'hold' ? this.rise : 0)]
    this.to.wake()
  }

  private readonly up = (e: PointerEvent) => {
    const finger = this.fingers.get(e.pointerId)
    if (!finger) return
    this.fingers.delete(e.pointerId)
    const now = performance.now()
    const still = moved(finger) < STILL
    const tapped = finger.touch && now - finger.since < 250 && still
    const done = e.type === 'pointerup'
    // 沒按著 Ctrl 點一下：不選了。拖空的地方只是移動桌面，選起來的還在
    const clicked = done && !e.button && !this.selecting && !finger.adding && moved(finger) < (finger.touch ? STILL : STEADY)
    if (finger.role === 'press') {
      if (done && finger.piece >= 0) this.to.toggle(finger.piece)
      else if (done && !finger.adding) this.to.unpick()
    } else if (finger.role === 'box') {
      this.to.boxed(done)
    } else if (finger.role === 'hold') {
      if (this.to.holding()) {
        if (tapped) this.to.putBack()
        else this.to.drop(finger.touch)
      }
      if (clicked) this.to.unpick()
    } else if (finger.role === 'pinch') {
      // 剩下的那根手指接著平移
      for (const f of this.fingers.values()) if (f.role === 'pinch') Object.assign(f, { role: 'pan', vx: 0, vy: 0, last: now })
    } else if (finger.role === 'pan' && finger.touch && !tapped && !this.fingers.size && now - finger.last < 60) {
      this.camera.fling(finger.vx, finger.vy)
    }
    if (this.armed) {
      if (finger.role === 'pan' && still && done && !e.button) this.to.ping(finger.x, finger.y)
    } else {
      if (finger.role === 'pan' && clicked) this.to.unpick()
      if (tapped && (finger.role === 'pan' || finger.role === 'hold' || finger.role === 'none')) this.tap(finger.x, finger.y, now)
    }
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
    // 觸控板兩指開合時 ctrlKey 是 true，每次的量小很多；真的按著 Ctrl 轉滾輪就跟沒按一樣
    const most = e.ctrlKey ? 0.2 : 0.41
    const turn = e.deltaY * step * (e.ctrlKey ? 0.01 : 0.0017)
    this.camera.zoomBy(Math.exp(-Math.max(-most, Math.min(most, turn))), ...this.at(e))
    this.to.wake()
  }

  /** 按著 Ctrl 的時候游標換成十字，看得出可以拉框 */
  private readonly modifier = (e: Event) => {
    if (!(e instanceof KeyboardEvent)) this.setAdding(false)
    else if (e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift') this.setAdding(e.type === 'keydown')
  }

  private setAdding(adding: boolean) {
    if (this.adding === adding) return
    this.adding = adding
    this.cursor()
  }

  /** 一次退一步：不點「？」、框不拉了、手上的放回去、都不選了、不框選了 */
  private back() {
    if (this.armed) this.to.disarm()
    else if (this.finger('box')) this.unbox()
    else if (this.to.holding()) this.to.putBack()
    else if (!this.to.unpick() && this.selecting) this.to.leave()
    this.cursor()
  }

  private readonly key = (e: KeyboardEvent) => {
    // 按著 Ctrl 拉框的時候也可以按 Esc 收掉
    if (e.defaultPrevented || ((e.ctrlKey || e.metaKey || e.altKey) && e.key !== 'Escape')) return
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
      Escape: () => this.back(),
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
    const busy = this.finger('hold') ? 'hold' : this.finger('box') || this.finger('press') ? 'select' : this.fingers.size ? 'pan' : ''
    this.surface.dataset.hand = busy || (this.armed ? 'ping' : this.selecting || this.adding ? 'select' : '')
  }

  private atEdge(x: number, y: number) {
    const { width, height } = this.camera
    return x < EDGE || y < EDGE || x > width - EDGE || y > height - EDGE
  }

  /** 每一格：手指上方的高度、靠近邊緣自己捲。回傳還有沒有在動 */
  tick(dt: number): boolean {
    const held = this.finger('hold') ?? this.finger('box')
    if (!held) return false
    if (held.role === 'hold' && !this.to.holding()) {
      // 手上的東西被收走了，這根手指改成平移桌面
      held.role = 'pan'
      this.cursor()
      return false
    }
    let busy = false
    if (held.touch && held.role === 'hold') {
      // 片越小越容易被手指擋住，浮得越高
      const goal = Math.min(50, Math.max(16, 60 - this.camera.zoom * 0.4))
      if ((moved(held) > 5 || this.rise > 0) && Math.abs(goal - this.rise) > 0.5) {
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
    this.point = [held.x, held.y - (held.role === 'hold' ? this.rise : 0)]
    return busy
  }
}
