// 操作：滑鼠轉視角，按住左鍵往後拉蓄力、放開打出去；手機拖畫面轉視角、右邊的力道條往下拉；鍵盤也能玩。
// 蓄力的時候左右移也會轉方向。

/** 滑鼠要往後拉幾個像素才是全力 */
const FULL = 430
/** 移動一個像素轉幾弧度：滑鼠、手指 */
const TURN = 0.0024
const SWIPE = 0.0062
/** 蓄力的時候轉得慢一點，好微調；力道條在螢幕邊邊，手指能移的地方小，所以慢得少一點 */
const AIM = { mouse: 0.6, finger: 0.8 }
/** 拉不到這麼多就放開：不打 */
export const LEAST = 0.02

/** 手指在力道條上移了多少（像素）、什麼時候、拉到全力要幾個像素 */
export interface RailMove {
  x: number
  y: number
  at: number
  room: number
}

export class Input {
  sensitivity = 1
  /** 現在能不能打（遊戲每一格更新） */
  ready = false
  /** 在打球的畫面上：要接滑鼠、鍵盤 */
  active = false
  /** 沒辦法鎖住游標時：左鍵拖曳蓄力、右鍵拖曳轉視角 */
  free = false
  onShoot: (power: number) => void = () => {}
  /** 按了一個鍵：開選單、聊天、換人看這些由頁面決定 */
  onKey: (code: string) => void = () => {}

  private target: HTMLElement | null = null
  private lookX = 0
  private lookY = 0
  private wheelBy = 0
  private keys = new Set<string>()
  private held = false
  private turning = false
  private pull: number | null = null
  /** 按住空白鍵：力道自己上上下下 */
  private hold: number | null = null
  private rail = false
  /** 手指在力道條上拉了幾成。球還沒停也先記著，能打的時候直接接上 */
  private along = 0
  private last = { x: 0, y: 0 }
  /** 蓄力時最近一小段路：左右、上下各走了多少，最後一次是什麼時候 */
  private drift = { x: 0, y: 0, at: 0 }
  /** 上次是遊戲自己放開游標的（看成績、開選單），不是使用者按 Esc */
  private released = false

  /** 蓄了多大的力（0～1）；沒有在蓄力是 null */
  get power(): number | null {
    if (this.hold !== null) {
      const t = (this.hold / 1.5) % 2
      return Math.max(0.001, t < 1 ? t : 2 - t)
    }
    return this.pull === null ? null : Math.min(1, Math.max(0, this.pull))
  }

  get locked(): boolean {
    return this.target !== null && document.pointerLockElement === this.target
  }

  attach(target: HTMLElement) {
    this.target = target
    window.addEventListener('mousemove', this.move)
    window.addEventListener('mousedown', this.down)
    window.addEventListener('mouseup', this.up)
    window.addEventListener('keydown', this.keyDown)
    window.addEventListener('keyup', this.keyUp)
    window.addEventListener('blur', this.reset)
    target.addEventListener('wheel', this.wheel, { passive: false })
    target.addEventListener('contextmenu', this.menu)
    document.addEventListener('pointerlockchange', this.lockChange)
    document.addEventListener('pointerlockerror', this.lockError)
  }

  detach() {
    window.removeEventListener('mousemove', this.move)
    window.removeEventListener('mousedown', this.down)
    window.removeEventListener('mouseup', this.up)
    window.removeEventListener('keydown', this.keyDown)
    window.removeEventListener('keyup', this.keyUp)
    window.removeEventListener('blur', this.reset)
    this.target?.removeEventListener('wheel', this.wheel)
    this.target?.removeEventListener('contextmenu', this.menu)
    document.removeEventListener('pointerlockchange', this.lockChange)
    document.removeEventListener('pointerlockerror', this.lockError)
    this.unlock()
    this.target = null
  }

  lock() {
    const t = this.target
    if (!t || this.locked || this.free) return
    if (!t.requestPointerLock) {
      this.free = true
      return
    }
    try {
      const p = t.requestPointerLock() as unknown
      if (p instanceof Promise) p.catch(() => {})
    } catch {
      this.free = true
    }
  }

  unlock() {
    if (!this.locked) return
    this.released = true
    document.exitPointerLock()
  }

  /** 新的一洞、關掉選單：瀏覽器准許不用再點一次的時候直接鎖回去 */
  relock() {
    if (document.hasFocus() && (this.released || navigator.userActivation?.isActive)) this.lock()
  }

  readonly reset = () => {
    this.held = this.turning = this.rail = false
    this.pull = this.hold = null
    this.keys.clear()
    this.lookX = this.lookY = this.wheelBy = 0
  }

  cancel() {
    this.pull = this.hold = null
    this.rail = false
  }

  private readonly lockChange = () => {
    if (this.locked) this.released = false
    else this.reset()
  }

  private readonly lockError = () => {
    // 剛按過 Esc 的一秒內瀏覽器不讓鎖：再點一次就好，不用換成自由游標
    this.reset()
  }

  private readonly menu = (e: Event) => {
    if (this.active) e.preventDefault()
  }

  private readonly wheel = (e: WheelEvent) => {
    if (!this.active) return
    e.preventDefault()
    const unit = e.ctrlKey ? 10 : e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 1 : 100
    this.wheelBy += Math.max(-3, Math.min(3, e.deltaY / unit)) * 0.11
  }

  private readonly move = (e: MouseEvent) => {
    if (!this.active) return
    const [dx, dy] = this.locked ? [e.movementX, e.movementY] : [e.clientX - this.last.x, e.clientY - this.last.y]
    this.last = { x: e.clientX, y: e.clientY }
    if (!this.locked && !this.free) return
    if (this.pull !== null && !this.rail) {
      const [turn, draw] = this.split(dx, dy, e.timeStamp, 0.22, 0.42)
      this.pull = Math.min(1, Math.max(0, this.pull + (dy * draw * this.sensitivity) / FULL))
      this.lookX += dx * turn * TURN * AIM.mouse * this.sensitivity
      return
    }
    if (this.locked || this.turning) {
      this.lookX += dx * TURN * this.sensitivity
      this.lookY += dy * TURN * this.sensitivity
    }
  }

  /**
   * 手往後拉多少會歪一點：幾乎是直的就只算力道，幾乎是橫的就只轉方向，斜斜的兩個都算。
   * 看的是最近一小段路，停一下再動就重新看。`lo`、`hi`：左右佔幾成開始轉、轉到滿。回傳左右、上下各算幾成
   */
  private split(dx: number, dy: number, now: number, lo: number, hi: number): [number, number] {
    const d = this.drift
    const [x, y] = [Math.abs(dx), Math.abs(dy)]
    const keep = Math.exp(-(x + y) / 14 - Math.max(0, now - d.at) / 80)
    d.x = d.x * keep + x
    d.y = d.y * keep + y
    d.at = now
    const side = d.x / Math.max(1e-6, d.x + d.y)
    const ramp = (v: number, a: number, b: number) => {
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
      return t * t * (3 - 2 * t)
    }
    return [ramp(side, lo, hi), ramp(1 - side, 0.22, 0.42)]
  }

  private readonly down = (e: MouseEvent) => {
    if (!this.active || e.target !== this.target) return
    this.last = { x: e.clientX, y: e.clientY }
    if (!this.locked && !this.free) return
    if (e.button === 0) {
      this.held = true
      // 馬上開始蓄力，不等下一格：不然中間移的那一點會變成轉視角
      if (this.ready && this.pull === null) this.pull = 0
    }
    if (e.button === 2) {
      if (this.power !== null) {
        this.cancel()
        this.held = false
      } else this.turning = this.free
    }
  }

  private readonly up = (e: MouseEvent) => {
    if (e.button === 2) this.turning = false
    if (e.button !== 0) return
    this.held = false
    if (this.pull !== null && !this.rail) this.fire()
  }

  private fire() {
    const power = this.power
    this.cancel()
    if (power !== null && power >= LEAST && this.ready) this.onShoot(power)
  }

  private readonly keyDown = (e: KeyboardEvent) => {
    if (!this.active || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName))) return
    if (/^(Arrow|Space|Tab)/.test(e.code)) e.preventDefault()
    if (!e.repeat) this.onKey(e.code)
    this.keys.add(e.code)
  }

  private readonly keyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code)
    if (e.code === 'Space' && this.hold !== null) this.fire()
  }

  // ── 觸控 ──
  touchLook(dx: number, dy: number) {
    this.lookX += dx * SWIPE * this.sensitivity
    this.lookY += dy * SWIPE * this.sensitivity
  }

  pinch(ratio: number) {
    if (ratio > 0 && Number.isFinite(ratio)) this.wheelBy += Math.log(ratio)
  }

  /** 右邊的力道條：按下去、按著移動、放開打出去、不打了。拇指往下拉會畫弧線，要橫得很明顯才算轉方向 */
  railBy(move: RailMove | 'press' | 'fire' | 'cancel') {
    if (move === 'fire') {
      if (this.rail) this.fire()
      return
    }
    if (move === 'cancel') {
      if (this.rail) this.cancel()
      return
    }
    let look = 0
    if (move === 'press') this.along = 0
    else {
      const [turn, draw] = this.split(move.x, move.y, move.at, 0.58, 0.76)
      this.along = Math.min(1, Math.max(0, this.along + (move.y * draw) / move.room))
      look = move.x * turn * SWIPE * AIM.finger * this.sensitivity
    }
    if (!this.ready) return
    this.rail = true
    this.pull = this.along
    this.lookX += look
  }

  /** 每一格讀一次：視角轉多少、遠近變幾倍 */
  read(dt: number, out: { x: number; y: number; zoom: number }) {
    if (!this.ready) {
      if (this.power !== null) this.cancel()
    } else if (this.held && this.pull === null) this.pull = 0
    if (this.hold !== null) this.hold += dt
    else if (this.ready && this.keys.has('Space') && this.pull === null) this.hold = 0
    const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 0.2 : 1
    const key = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0)
    const kx = key('ArrowRight', 'KeyD') - key('ArrowLeft', 'KeyA')
    const ky = key('ArrowDown', 'KeyS') - key('ArrowUp', 'KeyW')
    out.x = this.lookX + kx * 1.5 * fine * dt
    out.y = this.lookY - ky * 1.0 * fine * dt
    out.zoom = Math.exp(this.wheelBy)
    this.lookX = this.lookY = this.wheelBy = 0
  }
}
