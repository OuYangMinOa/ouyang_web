/**
 * 桌面上的「？」：一片那個人顏色的拼圖，中間一個問號，三圈漣漪跟聲音的三下對拍（`pingsound.ts`）。
 * 點在畫面外面的，在螢幕邊緣指出方向，按了就飛過去看；飛到的時候標記才從頭開始播。
 *
 * 都是 DOM，動畫交給 CSS；這裡只在鏡頭動的時候把它們擺到對的位置，不會因為有標記就一直重畫桌面。
 */

import type { Camera } from './camera'
import { PIECE_SHAPE } from './Glyph'

/** 標記留多久；跟 `jigsaw.css` 的 `jg-ping` 一樣 */
const MARK_MS = 3400
/** 在畫面外面的留久一點，來得及按 */
const AWAY_MS = 7000
/** 同時最多幾個，再多就把最舊的收掉 */
const MOST = 12
/** 指方向的按鈕離畫面邊緣多遠：上下要讓開牌子和工具列 */
const EDGE = { x: 34, top: 96, bottom: 104 }
/** 標記的中心在畫面外這麼多，就算看不到了 */
const OUT = 8
/** 離畫面上緣不到這麼多，拼圖就立在點的下面，才不會被上面那排牌子蓋住 */
const LOW = 156

/** 圖示的那片轉了半圈：凸出來的那一頭朝下，像圖釘一樣指著點的地方；問號的點剛好落在那個脖子上 */
const TOKEN = `<svg viewBox="1.5 0.7 21 20.7" aria-hidden="true"><path class="jg-ping-piece" d="${PIECE_SHAPE}" transform="rotate(180 12 11.05)"/><path class="jg-ping-ask" d="M10.6 10a2.5 2.5 0 1 1 3.7 2.2c-.85.5-1.25 1-1.25 1.8M13.05 16.7h.01"/></svg>`

/** 聊天佔了畫面的哪裡：打開的面板（`panel`），或是飄過的那幾句話 */
type Cover = { box: DOMRect; panel: boolean } | null

type Ping = {
  /** 誰點的；同一個人在畫面外只留最新的那個方向 */
  who: number
  /** 在桌面的哪裡（單位是片） */
  x: number
  y: number
  mark: HTMLElement
  arrow: HTMLButtonElement
  /** 已經看到標記了，再移開也不用指方向 */
  seen: boolean
  timer: number
}

export class Pings {
  private readonly layer: HTMLElement
  private readonly visit: (x: number, y: number) => void
  private readonly all = new Set<Ping>()

  /** `layer` 蓋在桌面上；`visit` 是按了邊緣的按鈕要飛去哪裡 */
  constructor(layer: HTMLElement, visit: (x: number, y: number) => void) {
    this.layer = layer
    this.visit = visit
  }

  add(who: { id: number; name: string; color: number }, x: number, y: number, camera: Camera) {
    for (const old of this.all) if (old.who === who.id && !old.seen) this.remove(old)
    if (this.all.size >= MOST) this.remove([...this.all][0])

    const mark = document.createElement('div')
    mark.className = 'jg-ping'
    mark.setAttribute('aria-hidden', 'true')
    mark.innerHTML = `<i></i><i></i><i></i>${TOKEN}<b></b>`
    const arrow = document.createElement('button')
    arrow.type = 'button'
    arrow.className = 'jg-away'
    arrow.innerHTML = `<i></i>${TOKEN}<b></b>`
    arrow.setAttribute('aria-label', `${who.name} 在那邊點了「？」，過去看看`)
    for (const el of [mark, arrow]) {
      el.style.setProperty('--who', `var(--lot-${who.color + 1})`)
      el.querySelector('b')!.textContent = who.name
    }
    const ping: Ping = { who: who.id, x, y, mark, arrow, seen: false, timer: 0 }
    arrow.addEventListener('click', () => this.visit(x, y))
    this.layer.append(mark, arrow)
    this.all.add(ping)
    this.stay(ping, AWAY_MS)
    this.put(ping, camera, this.cover())
  }

  /** 鏡頭動了，重新擺 */
  place(camera: Camera) {
    if (!this.all.size) return
    const cover = this.cover()
    for (const ping of this.all) this.put(ping, camera, cover)
  }

  clear() {
    for (const ping of this.all) this.remove(ping)
  }

  private cover(): Cover {
    const chat = this.layer.closest('.jg-root')?.querySelector('.jg-chat, .jg-floats')
    const box = chat?.getBoundingClientRect()
    return chat && box?.height ? { box, panel: chat.matches('.jg-chat') } : null
  }

  private put(ping: Ping, camera: Camera, cover: Cover) {
    const [x, y] = camera.toScreen(ping.x, ping.y)
    const { width: w, height: h } = camera
    const inside = x > -OUT && y > -OUT && x < w + OUT && y < h + OUT
    // 在聊天面板底下也是看不到
    const under = cover?.panel && x > cover.box.left && x < cover.box.right && y > cover.box.top && y < cover.box.bottom
    if (inside && !under && !ping.seen) {
      ping.seen = true
      this.stay(ping, MARK_MS)
    }
    // display 從 none 變回來，CSS 動畫就會從頭播
    ping.mark.hidden = !ping.seen
    ping.arrow.hidden = ping.seen
    if (ping.seen) {
      ping.mark.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      ping.mark.toggleAttribute('data-low', y < LOW)
      return
    }
    // 從畫面中間往那個方向拉一條線，按鈕擺在碰到邊緣的地方
    const [cx, cy] = [w / 2, (EDGE.top + h - EDGE.bottom) / 2]
    const [dx, dy] = [x - cx, y - cy]
    const reach = Math.min((cx - EDGE.x) / Math.max(1, Math.abs(dx)), (cy - EDGE.top) / Math.max(1, Math.abs(dy)))
    let [ax, ay] = [cx + dx * reach, cy + dy * reach]
    // 不要躲在聊天後面：移到它的右邊；手機上它佔滿整個寬度，就移到上面
    if (cover && ax < cover.box.right + 36 && ay > cover.box.top - 54 && ay < cover.box.bottom + 24) {
      if (cover.box.right + 70 < w) ax = cover.box.right + 36
      else ay = cover.box.top - 54
    }
    ping.arrow.style.transform = `translate3d(${ax.toFixed(1)}px, ${ay.toFixed(1)}px, 0)`
    ping.arrow.style.setProperty('--turn', `${Math.atan2(dy, dx).toFixed(3)}rad`)
  }

  private stay(ping: Ping, ms: number) {
    clearTimeout(ping.timer)
    ping.timer = window.setTimeout(() => this.remove(ping), ms)
  }

  private remove(ping: Ping) {
    clearTimeout(ping.timer)
    ping.mark.remove()
    ping.arrow.remove()
    this.all.delete(ping)
  }
}
