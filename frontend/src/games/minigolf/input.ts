// 操作：滑鼠轉視角，按住左鍵往後拉蓄力、放開打出去；手機拖畫面轉視角、右邊的力道條往下拉；鍵盤也能玩。

/** 滑鼠要往後拉幾個像素才是全力 */
const FULL = 430
const TURN = 0.0024
/** 拉不到這麼多就放開：不打 */
export const LEAST = 0.02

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
  private last = { x: 0, y: 0 }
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
      this.pull = Math.min(1, Math.max(0, this.pull + (dy * this.sensitivity) / FULL))
      return
    }
    if (this.locked || this.turning) {
      this.lookX += dx * TURN * this.sensitivity
      this.lookY += dy * TURN * this.sensitivity
    }
  }

  private readonly down = (e: MouseEvent) => {
    if (!this.active || e.target !== this.target) return
    this.last = { x: e.clientX, y: e.clientY }
    if (!this.locked && !this.free) return
    if (e.button === 0) this.held = true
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
    this.lookX += dx * 0.0062 * this.sensitivity
    this.lookY += dy * 0.0062 * this.sensitivity
  }

  pinch(ratio: number) {
    if (ratio > 0 && Number.isFinite(ratio)) this.wheelBy += Math.log(ratio)
  }

  /** 右邊的力道條：`pull` 是往下拉了幾成；null 是放開 */
  railTo(pull: number | null) {
    if (pull === null) {
      if (this.rail) this.fire()
      this.rail = false
    } else if (this.ready) {
      this.rail = true
      this.pull = Math.min(1, Math.max(0, pull))
    }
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
