// 把鍵盤滑鼠、觸控、遊戲手把合成一組操作。
// 電腦：WASD 移動、滑鼠瞄準（鎖定游標）、左鍵施法（按住連發）、Q／E／R 另外三招、
// Shift 或右鍵衝刺、空白鍵跳（空中再按一次二段跳）、按住 F 救人、滾輪把鏡頭拉近拉遠。沒有滑鼠也能用方向鍵轉頭。

export type Controls = {
  /** 往右、往前（-1～1，合起來不超過 1） */
  strafe: number
  forward: number
  fire: boolean
  /** 按著救人鍵 */
  revive: boolean
}

/** 按下去那一刻才算一次的動作 */
export type PadAction = 'skill1' | 'skill2' | 'ult' | 'dash' | 'jump' | 'menu'

export type TouchState = {
  /** 左邊搖桿：往右、往前（-1～1） */
  moveX: number
  moveY: number
  fire: boolean
  revive: boolean
}

// 用 code 而不是 key：注音輸入法開著時 WASD 一樣能用
const KEYS = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  revive: ['KeyF'],
  lookLeft: ['ArrowLeft'],
  lookRight: ['ArrowRight'],
  lookUp: ['ArrowUp'],
  lookDown: ['ArrowDown'],
}
const PRESS: Record<string, PadAction> = {
  KeyQ: 'skill1',
  KeyE: 'skill2',
  KeyR: 'ult',
  ShiftLeft: 'dash',
  ShiftRight: 'dash',
  Space: 'jump',
}
const CAPTURE = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab'])
/** 方向鍵、手把右搖桿轉頭的速度（弧度／秒） */
const KEY_TURN = 2.2
const PAD_TURN = 2.8
/** 滾輪一格，鏡頭離角色的距離變成幾倍（存的是對數，加起來就是連乘） */
const WHEEL_ZOOM = Math.log(1.1)
/** 手把按鈕：A 跳、B 衝刺、X／Y 第二、三招、RB 第四招、Start 選單 */
const PAD_PRESS: [number, PadAction][] = [
  [0, 'jump'],
  [1, 'dash'],
  [2, 'skill1'],
  [3, 'skill2'],
  [5, 'ult'],
  [9, 'menu'],
]

function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
}

export class Input {
  readonly touch: TouchState = { moveX: 0, moveY: 0, fire: false, revive: false }
  /** 對戰中才攔截按鍵、滑鼠 */
  capture = false
  /** 對戰的畫面（自己打或觀戰）才收滾輪 */
  scroll = false
  /** 滑鼠靈敏度（倍數） */
  sensitivity = 1
  /** 這一格累積的轉頭量（弧度），讀完歸零 */
  private lookX = 0
  private lookY = 0
  /** 這一格累積的鏡頭遠近：距離要變成幾倍的對數（往外拉是正的），讀完歸零 */
  private zoomBy = 0
  private readonly keys = new Set<string>()
  private mouseFire = false
  private padPrev: boolean[] = []
  private readonly actions: PadAction[] = []
  private target: HTMLElement | null = null

  private readonly down = (e: KeyboardEvent) => {
    if (typing(e.target)) return
    this.keys.add(e.code)
    if (!this.capture) return
    if (CAPTURE.has(e.code)) e.preventDefault()
    if (e.repeat) return
    const action = PRESS[e.code]
    if (action) this.actions.push(action)
  }
  private readonly up = (e: KeyboardEvent) => {
    this.keys.delete(e.code)
  }
  private readonly blur = () => this.reset()
  private readonly move = (e: MouseEvent) => {
    if (!this.locked) return
    const k = 0.0022 * this.sensitivity
    this.lookX += e.movementX * k
    this.lookY += e.movementY * k
  }
  private readonly mouseDown = (e: MouseEvent) => {
    if (!this.capture) return
    if (!this.locked) {
      if (e.target === this.target) this.lock()
      return
    }
    if (e.button === 0) this.mouseFire = true
    if (e.button === 2) this.actions.push('dash')
  }
  private readonly mouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mouseFire = false
  }
  private readonly wheel = (e: WheelEvent) => {
    if (!this.scroll) return
    e.preventDefault()
    // 滾輪一格：照像素算的大約 100、照行算的是 3；觸控板的兩指縮放（瀏覽器會帶著 ctrl）一次只有一點點
    const unit = e.ctrlKey ? 10 : e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 1 : 100
    this.zoomBy += Math.max(-3, Math.min(3, e.deltaY / unit)) * WHEEL_ZOOM
  }
  private readonly menu = (e: Event) => {
    if (this.capture) e.preventDefault()
  }
  private readonly lockChange = () => {
    if (!this.locked) this.mouseFire = false
  }

  get locked(): boolean {
    return this.target !== null && document.pointerLockElement === this.target
  }

  attach(target: HTMLElement) {
    this.target = target
    window.addEventListener('keydown', this.down)
    window.addEventListener('keyup', this.up)
    window.addEventListener('blur', this.blur)
    window.addEventListener('mousemove', this.move)
    window.addEventListener('mousedown', this.mouseDown)
    window.addEventListener('mouseup', this.mouseUp)
    target.addEventListener('contextmenu', this.menu)
    // 游標鎖住時滾輪的事件也是送到畫面上；要擋掉預設的捲動，所以不能是 passive
    target.addEventListener('wheel', this.wheel, { passive: false })
    document.addEventListener('pointerlockchange', this.lockChange)
  }

  detach() {
    window.removeEventListener('keydown', this.down)
    window.removeEventListener('keyup', this.up)
    window.removeEventListener('blur', this.blur)
    window.removeEventListener('mousemove', this.move)
    window.removeEventListener('mousedown', this.mouseDown)
    window.removeEventListener('mouseup', this.mouseUp)
    this.target?.removeEventListener('contextmenu', this.menu)
    this.target?.removeEventListener('wheel', this.wheel)
    document.removeEventListener('pointerlockchange', this.lockChange)
    this.unlock()
    this.target = null
  }

  lock() {
    const t = this.target
    if (!t || this.locked || !t.requestPointerLock) return
    try {
      const p = t.requestPointerLock() as unknown
      if (p instanceof Promise) p.catch(() => {})
    } catch {
      // 不支援就算了，方向鍵也能轉頭
    }
  }

  unlock() {
    if (this.locked) document.exitPointerLock()
  }

  reset() {
    this.keys.clear()
    this.mouseFire = false
    this.lookX = this.lookY = 0
    this.zoomBy = 0
    this.actions.length = 0
    Object.assign(this.touch, { moveX: 0, moveY: 0, fire: false, revive: false })
  }

  /** 觸控的右半邊拖曳轉頭（像素） */
  touchLook(dx: number, dy: number) {
    this.lookX += dx * 0.0055 * this.sensitivity
    this.lookY += dy * 0.0055 * this.sensitivity
  }

  /** 觸控按鈕按下去的動作 */
  push(action: PadAction) {
    this.actions.push(action)
  }

  /** 觸控的兩指縮放：鏡頭離角色的距離變成 `ratio` 倍（兩指張開是拉近，小於 1） */
  zoom(ratio: number) {
    if (ratio > 0 && Number.isFinite(ratio)) this.zoomBy += Math.log(ratio)
  }

  /** 這一格鏡頭的距離要變成幾倍（讀完歸零） */
  takeZoom(): number {
    const ratio = Math.exp(this.zoomBy)
    this.zoomBy = 0
    return ratio
  }

  private any(codes: string[]) {
    return codes.some((c) => this.keys.has(c))
  }

  /** 讀出這一刻的操作；轉頭量寫進 `look`（讀完歸零），剛按下的動作放進 `actions` */
  read(out: Controls, look: { x: number; y: number }, actions: PadAction[], dt: number) {
    let strafe = (this.any(KEYS.right) ? 1 : 0) - (this.any(KEYS.left) ? 1 : 0) + this.touch.moveX
    let forward = (this.any(KEYS.forward) ? 1 : 0) - (this.any(KEYS.back) ? 1 : 0) + this.touch.moveY
    let fire = this.mouseFire || this.touch.fire
    let revive = this.any(KEYS.revive) || this.touch.revive
    let lx = this.lookX + ((this.any(KEYS.lookRight) ? 1 : 0) - (this.any(KEYS.lookLeft) ? 1 : 0)) * KEY_TURN * dt
    let ly = this.lookY + ((this.any(KEYS.lookDown) ? 1 : 0) - (this.any(KEYS.lookUp) ? 1 : 0)) * KEY_TURN * 0.7 * dt
    this.lookX = this.lookY = 0

    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard')
    if (pad) {
      const dead = (v: number) => (Math.abs(v) < 0.15 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.15) / 0.85))
      strafe += dead(pad.axes[0] ?? 0)
      forward -= dead(pad.axes[1] ?? 0)
      const rx = dead(pad.axes[2] ?? 0)
      const ry = dead(pad.axes[3] ?? 0)
      lx += Math.sign(rx) * rx * rx * PAD_TURN * dt * this.sensitivity
      ly += Math.sign(ry) * ry * ry * PAD_TURN * 0.7 * dt * this.sensitivity
      fire ||= (pad.buttons[7]?.value ?? 0) > 0.3
      revive ||= !!pad.buttons[4]?.pressed
      const pressed = pad.buttons.map((b) => b.pressed)
      for (const [i, action] of PAD_PRESS) if (pressed[i] && !this.padPrev[i]) actions.push(action)
      this.padPrev = pressed
    }
    actions.push(...this.actions)
    this.actions.length = 0

    const len = Math.hypot(strafe, forward)
    out.strafe = len > 1 ? strafe / len : strafe
    out.forward = len > 1 ? forward / len : forward
    out.fire = fire
    out.revive = revive
    look.x = lx
    look.y = ly
  }
}
