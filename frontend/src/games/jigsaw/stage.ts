/**
 * 一張拼圖的畫面：把連線、桌面、鏡頭、操作、畫面引擎接在一起，每一格畫面都在這裡跑，沒有東西在動就不畫。
 * React 只管外面的按鈕和名單，從 `snapshot` 讀要顯示的東西（`Play.tsx`）。
 */

import { calmMotion } from '../shared/stage'
import { UNIT } from './board'
import { Camera, type Inset, type Rect } from './camera'
import { Cursors } from './cursors'
import { Cut } from './cut'
import { Finder } from './finder'
import { Hands } from './hands'
import { Link } from './link'
import { readInks, readLook } from './look'
import { Painter, pieceSize, type Lens } from './painter'
import { Pings } from './pings'
import type { Sound } from './sounds'
import { Table, type Person } from './table'
import { PROTOCOL, type Done, type Info, type Line, type ServerMessage } from './types'

export type PersonView = { id: number; name: string; color: number; snaps: number; holding: boolean; here: boolean }

/** 說明牌掛在畫面的哪裡（CSS 像素）：寬螢幕在畫框右邊、下緣對齊畫框，窄螢幕在畫框下面 */
export type LabelSpot = { beside: true; left: number; bottom: number } | { beside: false; top: number }

/** 聊天的一句話。`n` 一直往上加，看過的是 0 或更小，才知道哪幾句是新的 */
export type ChatLine = Pick<Line, 'name' | 'color' | 'text' | 'at'> & { n: number; mine: boolean }

export type Snapshot = {
  /** opening 是還在載入，lost 是斷線、正在重連，failed 是打不開了 */
  status: 'opening' | 'live' | 'lost' | 'failed'
  /** 圖片下載了多少 0～1 */
  loaded: number
  failure: { code: string; message: string } | null
  info: Info | null
  joined: number
  people: PersonView[]
  me: number
  owner: boolean
  done: Done | null
  chat: ChatLine[]
  /** 接下來點桌面是要點「？」 */
  asking: boolean
  /** 框選中（工具列的按鈕）、選起來幾片、正在一起搬好幾組 */
  selecting: boolean
  picked: number
  hauling: boolean
  /** 只看邊緣的片 */
  edges: boolean
  /** 拼完、收尾的動畫也播完了，說明牌掛這裡 */
  label: LabelSpot | null
  /** 原圖的網址（給參考圖用） */
  picture: string | null
}

export type StageOptions = {
  id: string
  /** 這個瀏覽器、這個分頁的代號，和名字 */
  player: string
  tab: string
  name: string
  /** 剛做好的：先看一眼完整的圖再打散 */
  intro: boolean
  /** 上次來的時候，聊天看到哪裡（Unix 秒） */
  heard: number
  sound: (sound: Sound) => void
  say: (text: string) => void
  /** 圖片解開了，可以拿去做縮圖 */
  opened: (picture: ImageBitmap, info: Info) => void
}

/** 最多用幾倍的像素密度；再高看不太出來，顯示卡卻要多畫一倍 */
const MAX_DENSITY = 2
/** 畫面大於這麼多像素、又跟不上的時候，降低密度 */
const BIG_CANVAS = 3_500_000
/** 自己的滑鼠最快多久送一次 */
const POINT_MS = 50
const INTRO_MS = 1000
/** 放下時多近就吸過去（畫面上的像素）；手指比較不準 */
const REACH = { mouse: 15, touch: 24 }
const SLACK = 20
const INSET: Inset = { top: 66, right: 0, bottom: 74, left: 0 }
/** 聊天手上最多留幾句（剛連上時伺服器給的是最近 100 句） */
const MAX_LINES = 300
/** 點完「？」多久沒再點，就回到平常的樣子 */
const ASK_MS = 1800
/** 一秒最多響幾個別人的「？」 */
const MAX_PINGS = 5
/** 說明牌大概多大，拼完的時候替它留位置；寬度跟 `jigsaw.css` 的 `.jg-label` 一樣 */
const LABEL = { width: 272, height: 224, gap: 10 }

export const EMPTY: Snapshot = {
  status: 'opening',
  loaded: 0,
  failure: null,
  info: null,
  joined: 0,
  people: [],
  me: 0,
  owner: false,
  done: null,
  chat: [],
  asking: false,
  selecting: false,
  picked: 0,
  hauling: false,
  edges: false,
  label: null,
  picture: null,
}

/** 一口氣最多 `burst` 次，之後每 `every` 毫秒補回一次：跟後端的 `allow` 一樣，但嚴一點，才不會送過去才被擋 */
function quota(burst: number, every: number) {
  let full = 0
  return (now: number) => {
    const next = Math.max(full, now) + every
    if (next > now + every * burst) return false
    full = next
    return true
  }
}

export class Stage {
  private readonly host: HTMLElement
  private readonly options: StageOptions
  private readonly canvas: HTMLCanvasElement
  /** 正在拉的框 */
  private readonly lasso: HTMLElement
  private readonly cursors: Cursors
  private readonly pings: Pings
  private readonly link: Link
  private readonly off = new AbortController()
  private readonly sizes: ResizeObserver
  private readonly pulse: number
  private name: string
  /** 系統設定「減少動態效果」 */
  private readonly calm = calmMotion()

  private hello = { you: 0, owner: false }
  private table: Table | null = null
  private camera: Camera | null = null
  private hands: Hands | null = null
  private finder: Finder | null = null
  private painter: Painter | null = null
  private building = false
  private blob: Blob | null = null
  private url: string | null = null

  private density = 1
  private raf = 0
  private last = 0
  private running = false
  private pace = 16
  private paceSince = 0
  private ghost = 0
  private ghostGoal = 0
  private framed = 0
  /** 拼完的那一刻；掃光和裱框照它算 */
  private finale = 0
  private sentAt = 0
  private sentPoint = ''
  private readonly mayAsk = quota(5, 1000)
  private readonly mayTalk = quota(5, 1500)
  private readonly mayRing = quota(MAX_PINGS, 1000 / MAX_PINGS)
  private readonly mayTick = quota(1, 1200)
  private askTimer = 0
  /** 聊天編到第幾句了 */
  private lines = 0
  /** 說出去了、伺服器還沒送回來的：斷線的話，重新連上再說一次 */
  private unheard: string[] = []
  private reconnected = false

  private view = EMPTY
  private viewStale = false
  private readonly listeners = new Set<() => void>()

  constructor(host: HTMLElement, options: StageOptions) {
    this.host = host
    this.options = options
    this.name = options.name
    this.canvas = document.createElement('canvas')
    this.lasso = document.createElement('div')
    this.lasso.className = 'jg-lasso'
    this.lasso.hidden = true
    const layer = document.createElement('div')
    layer.className = 'jg-cursors'
    layer.setAttribute('aria-hidden', 'true')
    const above = document.createElement('div')
    above.className = 'jg-pings'
    host.append(this.canvas, this.lasso, layer, above)
    this.cursors = new Cursors(layer, this.calm)
    this.pings = new Pings(above, (x, y) => this.fly(x, y))
    this.density = Math.min(MAX_DENSITY, window.devicePixelRatio || 1)

    const { signal } = this.off
    this.canvas.addEventListener('webglcontextlost', this.onContextLost, { signal })
    this.canvas.addEventListener('webglcontextrestored', () => void this.build(), { signal })
    document.addEventListener('visibilitychange', this.onVisible, { signal })
    this.sizes = new ResizeObserver(() => this.resize())
    this.sizes.observe(host)
    // 沒有東西在動時也要偶爾看一下：別人的滑鼠停久了要淡掉
    this.pulse = window.setInterval(() => this.table && this.table.people.size > 1 && this.wake(), 1000)

    this.link = new Link(
      () => {
        const url = new URL(`/api/games/jigsaw/${encodeURIComponent(options.id)}/ws`, location.href)
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
        url.search = new URLSearchParams({ v: String(PROTOCOL), player: options.player, tab: options.tab, name: this.name }).toString()
        return url.href
      },
      {
        message: this.onMessage,
        pointers: (data) => {
          this.table?.pointers(data, performance.now())
          this.wake()
        },
        lost: () => {
          this.table?.letGo()
          if (this.view.status === 'live') this.patch({ status: 'lost' })
          this.wake()
        },
        failed: (code, message) => this.fail(code, message),
      },
    )
    void this.download()
  }

  destroy() {
    this.link.close()
    this.off.abort()
    this.sizes.disconnect()
    clearInterval(this.pulse)
    clearTimeout(this.askTimer)
    this.pings.clear()
    cancelAnimationFrame(this.raf)
    this.hands?.destroy()
    this.painter?.destroy()
    this.painter = null
    this.listeners.clear()
    if (this.url) URL.revokeObjectURL(this.url)
    this.host.replaceChildren()
  }

  // ---- 給 React ----

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): Snapshot => {
    const { table } = this
    if (this.viewStale && table) {
      this.viewStale = false
      this.view = {
        ...this.view,
        info: table.info,
        joined: table.board.joined,
        me: table.me,
        owner: table.owner,
        done: table.done,
        picked: table.selected,
        hauling: (table.hold?.hand.length ?? 0) > 1,
        people: [...table.people.values()]
          .map(({ id, name, color, snaps, hold, here }) => ({ id, name, color, snaps, holding: hold !== null, here }))
          .sort((a, b) => b.snaps - a.snaps || a.id - b.id),
      }
    }
    return this.view
  }

  private patch(changes: Partial<Snapshot>) {
    this.view = { ...this.view, ...changes }
    this.changed()
  }

  private readonly changed = () => {
    this.viewStale = true
    for (const listener of this.listeners) listener()
  }

  zoom(factor: number) {
    const { camera } = this
    camera?.zoomBy(factor, camera.width / 2, camera.height / 2)
    this.wake()
  }

  /** 看整張桌面；拼完了就對著畫框 */
  home() {
    const now = performance.now()
    if (this.table?.done) this.camera?.flyTo(this.hang().lens, now)
    else this.camera?.home(now)
    this.wake()
  }

  showGhost(on: boolean) {
    this.ghostGoal = on ? 1 : 0
    this.wake()
  }

  showEdges(on: boolean) {
    const { table } = this
    if (!table) return
    if (on) this.options.say(table.edgesLeft ? '先把外框拼起來：只留下邊緣的片' : '外框已經拼好了')
    table.showEdges(on)
    this.patch({ edges: table.edgesOnly })
    this.wake()
  }

  rename(name: string) {
    this.name = name
    this.link.send({ type: 'name', name })
  }

  again(key?: string) {
    this.link.send({ type: 'again', key })
  }

  /** 飛到那個人的滑鼠旁邊 */
  visit(id: number) {
    const person = this.table?.people.get(id)
    if (!person?.here) return
    this.cursors.pointOut(id, performance.now())
    this.fly(person.x / UNIT, person.y / UNIT)
  }

  private fly(x: number, y: number) {
    const { camera } = this
    camera?.flyTo({ x, y, zoom: Math.max(camera.zoom, 56) }, performance.now(), 700)
    this.wake()
  }

  /** 接下來點桌面是不是要點「？」 */
  ask(on: boolean) {
    clearTimeout(this.askTimer)
    this.hands?.arm(on)
    if (this.view.asking !== on) this.patch({ asking: on })
  }

  /** 框選：接下來在桌面上拖是拉框，點拼片是選起來。關掉的時候就都不選了 */
  select(on: boolean) {
    if (on) this.ask(false)
    this.hands?.select(on)
    if (!on) this.table?.unpick()
    if (this.view.selecting !== on) this.patch({ selecting: on })
  }

  /** 說一句話；false 是沒說出去，字要留著 */
  talk(text: string): boolean {
    if (!this.link.live) {
      this.options.say('連線斷了，重新連上再說')
      return false
    }
    if (!this.mayTalk(performance.now())) {
      this.options.say('說得太快了，稍等一下')
      return false
    }
    this.unheard.push(text)
    this.link.send({ type: 'say', text })
    return true
  }

  wipe(key?: string) {
    this.link.send({ type: 'wipe', key })
  }

  /** 網站換了風格或深淺：顏色重讀 */
  restyle() {
    const [look, inks] = [readLook(this.host), readInks(this.host)]
    if (this.table) this.table.inks = inks
    this.painter?.setLook(look)
    this.cursors.setLook(look, inks)
    this.wake()
  }

  // ---- 載入 ----

  private async download() {
    try {
      const res = await fetch(`/api/games/jigsaw/${encodeURIComponent(this.options.id)}/image`, { signal: this.off.signal })
      // 找不到的話連線那邊會說明原因
      if (res.status === 404) return
      if (!res.ok || !res.body) throw new Error(res.statusText)
      const total = Number(res.headers.get('content-length')) || 0
      const parts: Uint8Array<ArrayBuffer>[] = []
      const reader = res.body.getReader()
      for (let got = 0; ; ) {
        const { done, value } = await reader.read()
        if (done) break
        parts.push(value)
        got += value.length
        if (total) this.patch({ loaded: Math.min(1, got / total) })
      }
      this.blob = new Blob(parts, { type: res.headers.get('content-type') ?? 'image/jpeg' })
      this.url = URL.createObjectURL(this.blob)
      this.patch({ loaded: 1, picture: this.url })
      void this.build()
    } catch {
      if (!this.off.signal.aborted) this.fail('image', '圖片載不下來，檢查一下網路再重新整理')
    }
  }

  private fail(code: string, message: string) {
    this.link.close()
    this.patch({ status: 'failed', failure: { code, message } })
  }

  /** 圖片和桌面都到了就開始畫；顯示卡重置之後也從這裡重來 */
  private async build() {
    const { table, blob } = this
    if (!table || !blob || this.building || this.painter || this.off.signal.aborted) return
    this.building = true
    try {
      const picture = await createImageBitmap(blob)
      if (this.off.signal.aborted) return
      const { cols, rows, seed, shape } = table.info
      const cut = new Cut(cols, rows, seed, shape)
      const painter = new Painter(this.canvas, cut, picture, this.tableRect())
      painter.onReady = () => this.wake()
      await painter.prepare()
      this.options.opened(picture, table.info)
      picture.close()
      if (this.off.signal.aborted) return painter.destroy()
      this.painter = painter
      this.restyle()
      if (!this.hands) this.start(table, cut)
      this.patch({ status: this.link.live ? 'live' : 'lost' })
      this.wake()
    } catch (e) {
      if (!this.off.signal.aborted) this.fail('picture', e instanceof Error ? e.message : '這張圖打不開')
    } finally {
      this.building = false
    }
  }

  private start(table: Table, cut: Cut) {
    const camera = this.camera!
    this.finder = new Finder(cut)
    this.hands = new Hands(this.canvas, camera, {
      pick: (sx, sy, touch) => this.pick(sx, sy, touch),
      grab: (piece, sx, sy) => this.grab(piece, sx, sy),
      drop: (touch) => {
        this.follow(performance.now())
        table.drop(((touch ? REACH.touch : REACH.mouse) / camera.zoom) * UNIT, performance.now())
      },
      putBack: () => table.putBack(performance.now()),
      ping: (sx, sy) => this.ping(sx, sy),
      disarm: () => this.ask(false),
      picked: (piece) => table.isPicked(piece),
      toggle: (piece) => {
        const holder = table.toggle(piece)
        if (holder) this.options.say(`${holder.name} 正拿著這片`)
      },
      unpick: () => table.unpick(),
      boxed: (keep) => table.endBox(keep),
      leave: () => this.select(false),
      hover: (piece) => {
        table.hover = piece >= 0 ? table.board.of[piece] : null
      },
      holding: () => table.hold !== null,
      home: () => this.home(),
      wake: this.wake,
    })
    this.resize()
    const now = performance.now()
    if (table.done) {
      this.framed = 1
      const { lens, label } = this.hang()
      camera.show(lens)
      this.patch({ label })
      return
    }
    const intro = this.options.intro && table.board.joined === 0 && !this.calm
    if (intro) {
      table.burst(now, INTRO_MS, true)
      setTimeout(() => this.play('burst'), INTRO_MS)
    }
    this.approach(intro ? INTRO_MS + 1500 : 500)
  }

  /** 先看一眼整張桌面，太小的話再推近；等的時候使用者已經自己動了就算了 */
  private approach(wait: number) {
    const camera = this.camera!
    const { cols, rows } = this.table!.info
    const near = camera.start([0, 0, cols, rows])
    if (!near) return
    if (this.calm) return camera.show(near)
    const { zoom } = camera
    setTimeout(() => {
      if (this.off.signal.aborted || camera.touched || camera.zoom !== zoom || this.table?.done) return
      camera.flyTo(near, performance.now(), 1100)
      this.wake()
    }, wait)
  }

  private pick(sx: number, sy: number, touch: boolean): number {
    const { table, camera, finder } = this
    if (!table || !camera || !finder || table.done || table.flying) return -1
    const [x, y] = camera.toTable(sx, sy)
    const slack = touch ? SLACK : 0
    const [ax, ay] = camera.toTable(sx + slack, sy + slack)
    return finder.near(table, x, y, ax - x, ay - y)
  }

  /** 在畫面的這一點點一個「？」：自己馬上看到、聽到，不等伺服器 */
  private ping(sx: number, sy: number) {
    const { table, camera } = this
    if (!table || !camera || !this.link.live) return
    if (this.view.asking) {
      clearTimeout(this.askTimer)
      this.askTimer = window.setTimeout(() => this.ask(false), ASK_MS)
    }
    if (!this.mayAsk(performance.now())) return this.options.say('點太快了，稍等一下')
    const [x, y] = camera.toTable(sx, sy)
    const at = new DataView(table.pack(x * UNIT, y * UNIT).buffer)
    this.link.send({ type: 'ping', x: at.getUint16(0, true), y: at.getUint16(2, true) })
    const me = table.people.get(table.me)
    if (me) this.pings.add(me, x, y, camera)
    this.play('ping')
  }

  private grab(piece: number, sx: number, sy: number): boolean {
    const { table, camera } = this
    // 斷線的時候畫面上本來就有一行「正在重新連上」
    if (!table || !camera || !this.link.live) return false
    const [x, y] = camera.toTable(sx, sy)
    const holder = table.grab(piece, x * UNIT, y * UNIT)
    if (holder) this.options.say(`${holder.name} 正拿著這片`)
    return !holder
  }

  // ---- 伺服器的訊息 ----

  private readonly onMessage = (message: ServerMessage) => {
    const now = performance.now()
    const { table } = this
    switch (message.type) {
      case 'welcome':
        this.hello = message
        this.reconnected = true
        table?.welcome(message.you, message.owner)
        break
      case 'state':
        if (table) table.load(message, now)
        else this.sit(new Table(message, this.events))
        if (this.painter) this.patch({ status: 'live' })
        else void this.build()
        this.changed()
        break
      case 'ev':
        table?.receive(message.e, now)
        break
      case 'chat':
        this.hear(message.lines, message.all === true)
        break
      case 'deny':
        table?.deny(message.p)
        this.changed()
        break
      case 'notice':
        this.options.say(message.message)
        break
    }
    this.wake()
  }

  /** 新說的話；`all` 是剛連上時給的全部，要跟手上的對一下，看過的不要又當成新的 */
  private hear(lines: Line[], all: boolean) {
    const old = this.view.chat
    const last = old.at(-1)
    let known = 0
    if (all && last) known = lines.findLastIndex((l) => l.at === last.at && l.text === last.text && l.name === last.name) + 1
    else if (all) known = lines.filter((l) => l.at <= this.options.heard).length
    const me = this.table?.me
    const next = lines.map(({ id, name, color, text, at }, i) => ({ n: this.lines + 1 + i - known, name, color, text, at, mine: !all && id === me }))
    this.lines += lines.length - known
    this.patch({ chat: all ? next : [...old, ...next].slice(-MAX_LINES) })
    if (all) {
      // 斷線前說的，伺服器沒收到的再說一次
      const missed = lines.slice(known)
      this.unheard = this.reconnected ? this.unheard.filter((text) => !missed.some((l) => l.text === text)) : []
      this.reconnected = false
      for (const text of this.unheard) this.link.send({ type: 'say', text })
      return
    }
    for (const { mine, text } of next) if (mine) this.unheard = this.unheard.filter((t) => t !== text)
    if (next.some((l) => !l.mine) && this.mayTick(performance.now())) this.play('chat')
  }

  /** 第一次拿到桌面 */
  private sit(table: Table) {
    this.table = table
    table.welcome(this.hello.you, this.hello.owner)
    const { width, height, cols, rows } = table.info
    this.camera = new Camera(pieceSize(width, height, cols, rows), this.tableRect())
  }

  private readonly events = {
    change: () => {
      const { table } = this
      // 外框拼好了，再藏著其他的片桌上就空了
      if (table?.edgesOnly && !table.edgesLeft) {
        this.showEdges(false)
        if (table.board.groups.size) this.options.say('外框拼好了，其他的片放回桌上了')
      }
      this.changed()
    },
    send: (message: Parameters<Link['send']>[0]) => this.link.send(message),
    sound: (kind: Sound['kind'], mine: boolean, joined = 0, gained = 0) => this.options.sound({ kind, mine, joined, gained }),
    say: (text: string) => this.options.say(text),
    ping: (who: Person, x: number, y: number) => {
      const { camera } = this
      if (!camera || !this.hands) return
      this.pings.add(who, x / UNIT, y / UNIT, camera)
      if (this.mayRing(performance.now())) this.play('ping')
    },
    done: () => {
      this.finale = performance.now()
      this.play('done')
      setTimeout(() => {
        if (this.table?.done) this.camera?.flyTo(this.hang().lens, performance.now(), 1500)
        this.wake()
      }, 350)
      setTimeout(() => this.table?.done && this.patch({ label: this.hang().label }), 2300)
    },
    again: () => {
      this.select(false)
      this.finale = 0
      this.play('burst')
      this.patch({ label: null })
      this.camera?.home(performance.now())
    },
  }

  private play(kind: Sound['kind']) {
    this.options.sound({ kind, mine: true, joined: 0, gained: 0 })
  }

  private tableRect(): Rect {
    return this.table!.board.table.map((v) => v / UNIT) as Rect
  }

  /** 拼完的畫面：畫框和說明牌當成一組，擺在中間 */
  private hang(): { lens: Lens; label: LabelSpot } {
    const camera = this.camera!
    const { cols, rows } = this.table!.info
    const { width: w, height: h } = camera
    const beside = w >= 640 && w > h
    // 裱好框的範圍，外面留一點影子的位置
    const span = Math.min(cols, rows) * 0.15
    const [right, bottom] = beside ? [LABEL.width + LABEL.gap, 0] : [0, LABEL.height + LABEL.gap]
    const lens = camera.fit([-span, -span, cols + span, rows + span], 10, { top: 62, left: 0, right, bottom })
    const [x, y] = camera.toScreen(cols + span, rows + span, lens)
    const label: LabelSpot = beside ? { beside, left: x + LABEL.gap, bottom: h - y + 12 } : { beside, top: y + LABEL.gap }
    return { lens, label }
  }

  // ---- 每一格 ----

  private readonly wake = () => {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame)
  }

  private readonly frame = () => {
    this.raf = 0
    const { table, camera, hands, painter } = this
    if (!table || !camera || !hands || !painter) return
    const now = performance.now()
    const dt = this.running ? Math.min(50, now - this.last) : 16
    if (this.running) this.keepUp(now)
    this.last = now

    let busy = hands.tick(dt)
    busy = camera.tick(now, dt) || busy
    busy = this.follow(now) || busy
    this.frameBox(table, camera, hands.box)
    busy = table.tick(now, dt, painter.pieces) || busy
    busy = this.dress(now, dt) || busy
    const t = this.finale ? now - this.finale : Infinity
    painter.draw(
      {
        lens: camera,
        layer: table.layer,
        resting: table.resting,
        floating: table.floating,
        ghost: this.ghost,
        seam: 0.5 - this.framed * 0.2,
        sweep: [-0.3 + (t / 1700) * 1.9, t < 1700 ? 1 : 0],
        framed: 1 - (1 - this.framed) ** 3,
      },
      this.canvas.width,
      this.canvas.height,
      this.density,
    )
    busy = this.cursors.update(table.people, table.me, camera, hands.point, now, dt) || busy
    this.pings.place(camera)
    this.running = busy
    if (busy) this.wake()
  }

  /** 正在拉的框：畫出來，框到的片馬上浮起來 */
  private frameBox(table: Table, camera: Camera, box: Rect | null) {
    const { lasso } = this
    lasso.hidden = box === null
    if (!box) return
    table.box(box)
    const [x0, y0] = camera.toScreen(box[0], box[1])
    const [x1, y1] = camera.toScreen(box[2], box[3])
    lasso.style.transform = `translate3d(${x0.toFixed(1)}px, ${y0.toFixed(1)}px, 0)`
    lasso.style.width = `${(x1 - x0).toFixed(1)}px`
    lasso.style.height = `${(y1 - y0).toFixed(1)}px`
  }

  /** 裱框、原圖的淡入淡出 */
  private dress(now: number, dt: number): boolean {
    const done = this.table?.done ? 1 : 0
    if (this.finale && now - this.finale < 700) return true
    const near = (v: number, goal: number, ms: number) => (v < goal ? Math.min(goal, v + dt / ms) : Math.max(goal, v - dt / ms))
    this.framed = near(this.framed, done, done ? 1300 : 350)
    this.ghost = near(this.ghost, done ? 0 : this.ghostGoal, 220)
    const sweeping = this.finale > 0 && now - this.finale < 1750
    return sweeping || this.framed !== done || this.ghost !== (done ? 0 : this.ghostGoal)
  }

  /** 自己的滑鼠：手上的片跟著走，位置送給大家；回傳還有沒送出去的 */
  private follow(now: number): boolean {
    const table = this.table!
    const point = this.hands?.point
    // 一個人的時候不用送，手上拿著東西例外（太久沒動伺服器會替我們放下）
    const needed = table.people.size > 1 || table.hold !== null
    if (!point) {
      if (this.sentPoint && needed) this.link.send(new Uint8Array(1))
      this.sentPoint = ''
      return false
    }
    const [x, y] = this.camera!.toTable(...point).map((v) => v * UNIT) as [number, number]
    table.move(x, y)
    if (!needed) return false
    const packed = table.pack(x, y)
    const key = packed.join()
    if (key === this.sentPoint) return false
    if (now - this.sentAt < POINT_MS) return true
    this.sentPoint = key
    this.sentAt = now
    this.link.send(packed)
    return false
  }

  /** 很大的螢幕配上比較慢的顯示卡：跟不上就少畫一點像素 */
  private keepUp(now: number) {
    this.pace += (Math.min(100, now - this.last) - this.pace) * 0.06
    const pixels = this.canvas.width * this.canvas.height
    if (this.pace < 27 || this.density <= 1 || pixels < BIG_CANVAS || now - this.paceSince < 1500) return
    this.paceSince = now
    this.pace = 16
    this.density = Math.max(1, this.density * 0.8)
    this.resize()
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    const [pw, ph] = [Math.round(w * this.density), Math.round(h * this.density)]
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
    }
    this.cursors.resize(w, h, Math.min(MAX_DENSITY, window.devicePixelRatio || 1))
    const { camera } = this
    if (camera && (camera.width !== w || camera.height !== h)) {
      camera.resize(w, h, INSET)
      if (this.table?.done && this.framed === 1) {
        const { lens, label } = this.hang()
        camera.show(lens)
        if (this.view.label) this.patch({ label })
      }
    }
    // 改了大小畫布就清空了，不等下一格直接畫，才不會閃一下
    if (this.painter && this.hands) {
      cancelAnimationFrame(this.raf)
      this.frame()
    }
  }

  private readonly onVisible = () => {
    if (document.visibilityState === 'hidden') {
      if (this.sentPoint && !this.table?.hold) this.link.send(new Uint8Array(1))
      this.sentPoint = ''
      return
    }
    this.running = false
    this.wake()
  }

  private readonly onContextLost = (e: Event) => {
    // 手機切到別的 App 時顯示卡的資料可能會被收走，還回來再重建
    e.preventDefault()
    this.painter = null
  }
}
