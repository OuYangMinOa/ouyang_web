/** 跟伺服器的連線：斷了自己重連，回到前景、網路恢復時馬上試。訊息格式見 `types.ts`。 */

import type { ClientMessage, ServerMessage } from './types'

export type LinkEvents = {
  message: (message: ServerMessage) => void
  pointers: (data: DataView) => void
  /** 斷線了，會自己重連 */
  lost: () => void
  /** 伺服器說不用再連了 */
  failed: (code: string, message: string) => void
}

/** 在背景待了這麼久，回來時先確認連線還活著 */
const AWAY_MS = 20_000
const ANSWER_MS = 4000
const MAX_WAIT = 10_000

export class Link {
  private readonly url: () => string
  private readonly on: LinkEvents
  private socket: WebSocket | null = null
  private retry = 0
  private timer = 0
  private alarm = 0
  private hiddenAt = 0
  private over = false

  /** `url` 每次連線都重新算，名字改過也會用新的 */
  constructor(url: () => string, on: LinkEvents) {
    this.url = url
    this.on = on
    document.addEventListener('visibilitychange', this.onVisible)
    window.addEventListener('online', this.now)
    this.open()
  }

  private open() {
    const socket = new WebSocket(this.url())
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    socket.onmessage = ({ data }) => {
      if (socket !== this.socket) return
      clearTimeout(this.alarm)
      this.alarm = 0
      if (typeof data !== 'string') return this.on.pointers(new DataView(data as ArrayBuffer))
      const message = JSON.parse(data) as ServerMessage
      if (message.type === 'error') {
        this.close()
        this.on.failed(message.code, message.message)
        return
      }
      if (message.type === 'state') this.retry = 0
      this.on.message(message)
    }
    socket.onclose = () => {
      if (socket === this.socket) this.again()
    }
  }

  /** 換版時大家會同時斷線，隨機錯開才不會一起擠進來 */
  private again() {
    this.socket = null
    if (this.over) return
    this.on.lost()
    const wait = Math.min(MAX_WAIT, 700 * 1.8 ** this.retry++) * (0.6 + Math.random() * 0.8)
    clearTimeout(this.timer)
    this.timer = window.setTimeout(this.now, wait)
  }

  private readonly now = () => {
    if (this.over || this.socket) return
    clearTimeout(this.timer)
    this.open()
  }

  private readonly onVisible = () => {
    if (document.visibilityState === 'hidden') {
      this.hiddenAt = performance.now()
      return
    }
    if (!this.socket) return this.now()
    if (performance.now() - this.hiddenAt < AWAY_MS || this.alarm) return
    // 手機切到別的 App 時連線常常已經死了，瀏覽器卻還不知道：要一份桌面，等不到就重連
    this.send({ type: 'sync' })
    this.alarm = window.setTimeout(() => {
      this.alarm = 0
      const dead = this.socket
      this.socket = null
      dead?.close()
      this.on.lost()
      this.open()
    }, ANSWER_MS)
  }

  get live() {
    return this.socket?.readyState === WebSocket.OPEN
  }

  send(message: ClientMessage | Uint8Array<ArrayBuffer>) {
    if (!this.live) return
    this.socket?.send(message instanceof Uint8Array ? message : JSON.stringify(message))
  }

  close() {
    this.over = true
    clearTimeout(this.timer)
    clearTimeout(this.alarm)
    document.removeEventListener('visibilitychange', this.onVisible)
    window.removeEventListener('online', this.now)
    const { socket } = this
    this.socket = null
    socket?.close()
  }
}
