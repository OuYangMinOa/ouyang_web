/**
 * 桌面上的一切：拼片接成什麼樣子（`board.ts`）、誰在桌邊、誰拿著哪一組，以及每一片現在該畫在哪裡。
 *
 * 伺服器的訊息和自己的拿起、放下都改這裡；每一格呼叫 `tick`，每一片往它該在的地方滑過去，再把結果寫給畫面引擎。
 * 自己放下的時候先照同一套規則算出結果（`Board.drop`），馬上接起來；伺服器回來的跟算的一樣就什麼都不用做，
 * 不一樣（例如那一組剛好被別人拿走）就請伺服器把整張桌面再送一次。
 */

import { Board, UNIT, type Dropped, type Group } from './board'
import { DEPTH, EDGES, FLASH, LIFT, RING, SCALE, STRIDE, X, Y } from './painter'
import type { ClientMessage, Done, DropEvent, Info, StateMessage, TableEvent } from './types'

/** 拿著哪一片（連同它那一組），以及滑鼠減掉那組的位移 */
type Hold = { piece: number; gx: number; gy: number }

export type Person = {
  id: number
  name: string
  /** 第幾種顏色，0 開始 */
  color: number
  snaps: number
  /** 滑鼠現在畫在哪裡（千分之一片）；`here` 是在桌面上 */
  x: number
  y: number
  here: boolean
  /** 上次動的時間 */
  moved: number
  hold: Hold | null
  from: [x: number, y: number]
  to: [x: number, y: number]
  since: number
}

export type TableSound = 'pick' | 'put' | 'snap' | 'lock' | 'join'

export type TableEvents = {
  /** 名單、進度這些要重新顯示 */
  change: () => void
  send: (message: ClientMessage) => void
  /** `joined` 是接完之後整張接上幾片，`gained` 是這一下多了幾片 */
  sound: (sound: TableSound, mine: boolean, joined?: number, gained?: number) => void
  /** 有人來了、重新打散了…短短一句話 */
  say: (text: string) => void
  /** 別人在 (x, y) 點了一個「？」 */
  ping: (who: Person, x: number, y: number) => void
  /** 剛剛拼完了（打開時就已經拼好的不算） */
  done: () => void
  /** 重新打散 */
  again: () => void
}

/** 滑鼠位置的範圍比桌面再往外這麼多（跟後端的 `AROUND` 一樣） */
const AROUND = 3 * UNIT
const HIDDEN = 65535
/** 閃光一圈一圈往外傳：每遠一片晚幾毫秒、最遠幾片、一共亮多久 */
const RIPPLE = { step: 34, reach: 5, ms: 560 }
/** 比這個高的畫在「拿在手上」那一層 */
const AIRBORNE = 0.25
/** 打散時一片飛多久 */
const FLIGHT_MS = 950

export class Table {
  readonly info: Info
  readonly people = new Map<number, Person>()
  board: Board
  me = 0
  owner = false
  done: Done | null = null
  /** 自己手上的；`sure` 是伺服器確認過了 */
  hold: (Hold & { x: number; y: number; sure: boolean }) | null = null
  /** 滑鼠底下的那一組，微微浮起來 */
  hover: Group | null = null
  /** 只看邊緣的片 */
  edgesOnly = false
  /** 每個人的顏色 0xrrggbb，換風格時會換 */
  inks: number[] = []

  readonly resting: number[] = []
  readonly floating: number[] = []
  /** 一層的前後差多少 */
  layer = 0.01

  private readonly on: TableEvents
  /** 每一片現在畫在哪（位移，單位是片）、離桌面多高、多大 */
  private readonly at: Float32Array
  private readonly lift: Float32Array
  private readonly scale: Float32Array
  private readonly flashAt: Float64Array
  private readonly flashBy: Float32Array
  private readonly edges: Uint8Array
  private readonly depth: Float32Array
  /** 自己放下、伺服器還沒回的 */
  private sent: (Dropped & { p: number })[] = []
  private asked = false
  /** 接起來的樣子或前後順序變了，要重算 */
  private stale = true
  /** 每一組由下往上的順序、有邊緣片的組、在別人手上的組 */
  private order: Group[] = []
  private readonly borders = new Set<Group>()
  private readonly holders = new Map<Group, Person>()
  /** 飛散：從哪裡飛、每一片晚多久出發 */
  private flight: { from: Float32Array; delay: Float32Array; since: number } | null = null
  /** 滑鼠位置大約多久來一份 */
  private gap = 60
  private lastFrame = 0

  constructor(state: StateMessage, on: TableEvents) {
    this.info = state
    this.on = on
    this.board = new Board(state)
    const n = this.board.pieces
    this.at = new Float32Array(n * 2)
    this.lift = new Float32Array(n)
    this.scale = new Float32Array(n).fill(1)
    this.flashAt = new Float64Array(n)
    this.flashBy = new Float32Array(n)
    this.edges = new Uint8Array(n)
    this.depth = new Float32Array(n)
    this.adopt(state)
    this.board.of.forEach((g, p) => {
      if (g) this.at.set([g.x / UNIT, g.y / UNIT], p * 2)
    })
  }

  // ---- 伺服器的訊息 ----

  welcome(you: number, owner: boolean) {
    this.me = you
    this.owner = owner
    // 新的連線：手上的東西斷線時已經替我們放下了
    this.hold = null
    this.sent = []
  }

  /** 整張桌面重新送來：片從現在的地方滑過去 */
  load(state: StateMessage, now: number) {
    const scattered = state.joined === 0 && this.board.joined > 0
    this.board = new Board(state)
    this.asked = false
    this.sent = []
    this.hover = null
    this.adopt(state)
    if (scattered) this.burst(now, 0)
    this.on.change()
  }

  private adopt(state: StateMessage) {
    const now = performance.now()
    const before = new Map(this.people)
    this.people.clear()
    for (const [id, name, color, snaps, px, py] of state.people) {
      const old = before.get(id)
      const person = old ? { ...old, name, color, snaps, hold: null } : newPerson(id, name, color, snaps)
      this.point(person, px, py, now)
      this.people.set(id, person)
    }
    let mine = false
    for (const [id, piece, gx, gy] of state.held) {
      const person = this.people.get(id)
      if (person) person.hold = { piece, gx, gy }
      mine ||= id === this.me && piece === this.hold?.piece
    }
    // 伺服器已經替我們放下了（太久沒動）；還沒確認的是剛拿起來，訊息還在路上
    if (this.hold?.sure && !mine) this.hold = null
    this.done = state.done
    this.stale = true
  }

  receive(events: TableEvent[], now: number) {
    for (const e of events) this.apply(e, now)
    this.on.change()
  }

  private apply(e: TableEvent, now: number) {
    switch (e.e) {
      case 'join': {
        const [id, name, color, snaps] = e.p
        this.people.set(id, newPerson(id, name, color, snaps))
        if (this.people.size <= 12) {
          this.on.say(`${name} 來了`)
          this.on.sound('join', false)
        }
        break
      }
      case 'leave':
        this.people.delete(e.id)
        this.stale = true
        break
      case 'name': {
        const person = this.people.get(e.id)
        if (person) person.name = e.name
        break
      }
      case 'grab': {
        const group = this.board.of[e.p]
        if (group) this.board.raise(group)
        this.stale = true
        const person = this.people.get(e.id)
        if (person) person.hold = { piece: e.p, gx: e.x, gy: e.y }
        if (e.id === this.me) {
          if (this.hold?.piece === e.p) this.hold.sure = true
        } else if (this.hold && group && this.board.of[this.hold.piece] === group) {
          // 同一時間別人先拿到了
          this.hold = null
        }
        break
      }
      case 'drop':
        this.dropped(e, now)
        break
      case 'done':
        this.done = e.done
        this.on.done()
        break
      case 'again': {
        const who = this.people.get(e.id)
        if (who && e.id !== this.me) this.on.say(`${who.name} 重新打散了`)
        this.on.again()
        break
      }
      case 'ping': {
        const who = this.people.get(e.id)
        // 自己點的當下就畫出來了
        if (who && e.id !== this.me) this.on.ping(who, ...this.unpack(e.x, e.y))
        break
      }
    }
  }

  private dropped(e: DropEvent, now: number) {
    const mine = e.id === this.me
    const person = this.people.get(e.id)
    if (person) {
      person.hold = null
      person.snaps = e.s
    }
    if (mine) {
      const guess = this.sent.shift()
      if (guess) {
        const same =
          guess.p === e.p && guess.x === e.x && guess.y === e.y && guess.n === e.n && guess.lock === e.lock && guess.j.join() === e.j.join()
        if (!same) this.sync()
        return
      }
      // 沒有放下卻收到放下：太久沒動，伺服器替我們放的
      if (this.hold && this.board.of[this.hold.piece] === this.board.of[e.p]) this.hold = null
    }
    const before = this.board.joined
    if (!this.board.settle(e)) this.sync()
    this.stale = true
    this.land(e.p, e, mine, before, now)
  }

  /** 放下時的聲音和閃光；`before` 是放下之前接上幾片 */
  private land(piece: number, drop: Dropped, mine: boolean, before: number, now: number) {
    const { joined } = this.board
    this.on.sound(drop.lock ? 'lock' : joined > before ? 'snap' : 'put', mine, joined, joined - before)
    if (joined === before) return
    const group = this.board.of[piece]
    const [c, r] = this.board.cell(piece)
    const { cols, rows } = this.board
    const far = RIPPLE.reach
    for (let y = Math.max(0, r - far); y <= Math.min(rows - 1, r + far); y++) {
      for (let x = Math.max(0, c - far); x <= Math.min(cols - 1, c + far); x++) {
        const q = y * cols + x
        const away = Math.hypot(x - c, y - r)
        if (this.board.of[q] !== group || away > far) continue
        this.flashAt[q] = now + away * RIPPLE.step
        this.flashBy[q] = 1 - away / (far + 1)
      }
    }
  }

  /** 我以為拿到了，其實在別人手上 */
  deny(piece: number) {
    if (this.hold?.piece === piece) this.hold = null
    const at = this.sent.findIndex((s) => s.p === piece)
    if (at >= 0) {
      this.sent.splice(at, 1)
      this.sync()
    }
    this.stale = true
  }

  /** 跟伺服器對不起來了，整張重拿 */
  private sync() {
    if (this.asked) return
    this.asked = true
    this.on.send({ type: 'sync' })
  }

  /** 大家的滑鼠，6 bytes 一筆 */
  pointers(data: DataView, now: number) {
    const since = now - this.lastFrame
    this.lastFrame = now
    // 隔很久才來的是中間沒人動，不算
    if (since < 900) this.gap += (Math.min(450, Math.max(50, since)) - this.gap) * 0.2
    for (let i = 0; i + 6 <= data.byteLength; i += 6) {
      const person = this.people.get(data.getUint16(i, true))
      if (person) this.point(person, data.getUint16(i + 2, true), data.getUint16(i + 4, true), now)
    }
  }

  /** 這個人的滑鼠在 (px, py)：本來就在桌上的滑過去，剛出現的直接放在那裡 */
  private point(person: Person, px: number, py: number, now: number) {
    if (px === HIDDEN) {
      person.here = false
      return
    }
    const to = this.unpack(px, py)
    // 整張桌面重送的時候，沒動的人不要又亮起來
    if (person.here && to[0] === person.to[0] && to[1] === person.to[1]) return
    if (!person.here) [person.x, person.y] = to
    person.here = true
    person.from = [person.x, person.y]
    person.to = to
    person.since = person.moved = now
  }

  private unpack(px: number, py: number): [number, number] {
    const [x0, y0, x1, y1] = this.board.table
    return [
      x0 - AROUND + (px / 65534) * (x1 - x0 + 2 * AROUND),
      y0 - AROUND + (py / 65534) * (y1 - y0 + 2 * AROUND),
    ]
  }

  /** 自己的滑鼠要送出去的樣子 */
  pack(x: number, y: number): Uint8Array<ArrayBuffer> {
    const [x0, y0, x1, y1] = this.board.table
    const out = new DataView(new ArrayBuffer(4))
    const put = (at: number, v: number, a: number, b: number) =>
      out.setUint16(at, Math.round(Math.min(1, Math.max(0, (v - a + AROUND) / (b - a + 2 * AROUND))) * 65534), true)
    put(0, x, x0, x1)
    put(2, y, y0, y1)
    return new Uint8Array(out.buffer)
  }

  // ---- 自己動手 ----

  /** 拿著這一組的別人 */
  holderOf(group: Group): Person | null {
    if (this.stale) this.refresh()
    return this.holders.get(group) ?? null
  }

  /** 還有邊緣的片沒放上底板 */
  get edgesLeft(): boolean {
    if (this.stale) this.refresh()
    return this.borders.size > 0
  }

  /** 藏起來的（只看邊緣時，沒有邊緣片的組）；別人拿著的還是看得到 */
  private isHidden(group: Group) {
    return this.edgesOnly && !this.borders.has(group) && !this.holders.has(group)
  }

  /** 拿起來；在別人手上就回傳那個人 */
  grab(piece: number, x: number, y: number): Person | null {
    const group = this.board.of[piece]
    if (!group || this.hold) return null
    const holder = this.holderOf(group)
    if (holder) return holder
    ;[x, y] = [Math.round(x), Math.round(y)]
    this.hold = { piece, gx: x - group.x, gy: y - group.y, x, y, sure: false }
    this.board.raise(group)
    this.stale = true
    this.on.send({ type: 'grab', p: piece, x, y })
    this.on.sound('pick', true)
    return null
  }

  move(x: number, y: number) {
    if (this.hold) [this.hold.x, this.hold.y] = [Math.round(x), Math.round(y)]
  }

  /** 放下；`reach` 是多近就吸過去 */
  drop(reach: number, now: number) {
    const { hold } = this
    this.hold = null
    const group = hold && this.board.of[hold.piece]
    if (!group) return
    const [x, y, r] = [hold.x - hold.gx, hold.y - hold.gy, Math.round(reach)]
    this.on.send({ type: 'drop', x, y, r })
    const before = this.board.joined
    const dropped = this.board.drop(group, x, y, r, (g) => this.holderOf(g) !== null)
    this.sent.push({ ...dropped, p: hold.piece })
    this.stale = true
    this.land(hold.piece, dropped, true, before, now)
    this.on.change()
  }

  /** 拿錯了：放回原來的地方 */
  putBack(now: number) {
    const group = this.hold && this.board.of[this.hold.piece]
    if (!group || !this.hold) return
    this.move(group.x + this.hold.gx, group.y + this.hold.gy)
    this.drop(0, now)
  }

  /** 這一片現在畫在哪裡（位移，單位是片） */
  shown(piece: number): [number, number] {
    return [this.at[piece * 2], this.at[piece * 2 + 1]]
  }

  /** 斷線了：手上的留在現在的位置，等重新連上再對齊 */
  letGo() {
    const group = this.hold && this.board.of[this.hold.piece]
    if (group && this.hold) [group.x, group.y] = this.placeOf(this.hold, group)
    this.hold = null
    this.sent = []
    this.asked = false
  }

  // ---- 每一格 ----

  /** 從現在的樣子飛散到桌上，`wait` 是先停多久 */
  burst(now: number, wait: number, home = false) {
    const from = home ? new Float32Array(this.at.length) : this.at.slice()
    const { cols, rows } = this.board
    const far = Math.hypot(cols, rows) / 2
    const delay = Float32Array.from({ length: cols * rows }, (_, p) => {
      const [c, r] = this.board.cell(p)
      return wait + (Math.hypot(c + 0.5 - cols / 2, r + 0.5 - rows / 2) / far) * 420 + Math.random() * 160
    })
    this.flight = { from, delay, since: now }
    if (home) this.at.fill(0)
  }

  get flying() {
    return this.flight !== null
  }

  /** 拿著的組現在的位移（千分之一片），留在桌面上 */
  private placeOf(hold: Hold & { x: number; y: number }, group: Group): [number, number] {
    return this.board.clamp(group, hold.x - hold.gx, hold.y - hold.gy)
  }

  /** 往前走 `dt` 毫秒，把每一片寫進 `out`；回傳還有沒有東西在動 */
  tick(now: number, dt: number, out: Float32Array): boolean {
    if (this.stale) this.refresh()
    const { board, at, lift, scale } = this
    let busy = false

    /** 在手上的每一組：現在的位移、拿著的人的顏色 */
    const held = new Map<Group, { x: number; y: number; ink: number; mine: boolean }>()
    for (const person of this.people.values()) {
      const t = Math.min(1, (now - person.since) / (this.gap * 1.2))
      if (person.here) {
        person.x = person.from[0] + (person.to[0] - person.from[0]) * t
        person.y = person.from[1] + (person.to[1] - person.from[1]) * t
        if (t < 1) busy = true
      }
      const group = person.hold && person.id !== this.me ? board.of[person.hold.piece] : null
      if (group && person.hold) {
        const [x, y] = this.placeOf({ ...person.hold, x: person.x, y: person.y }, group)
        held.set(group, { x, y, ink: this.inks[person.color] ?? 0, mine: false })
      }
    }
    const mine = this.hold && board.of[this.hold.piece]
    if (mine && this.hold) {
      const [x, y] = this.placeOf(this.hold, mine)
      held.set(mine, { x, y, ink: -1, mine: true })
    }

    const slide = 1 - Math.exp(-dt / 42)
    const rise = 1 - Math.exp(-dt / 55)
    const { flight } = this
    let landed = true
    this.resting.length = this.floating.length = 0
    for (let p = 0; p < board.pieces; p++) {
      const group = board.of[p]
      const hand = group && held.get(group)
      const [ax, ay] = [p * 2, p * 2 + 1]
      const x = (hand ? hand.x : (group?.x ?? 0)) / UNIT
      const y = (hand ? hand.y : (group?.y ?? 0)) / UNIT
      let high = hand ? 1 : group && group === this.hover ? 0.2 : 0
      const u = flight ? Math.max(0, (now - flight.since - flight.delay[p]) / FLIGHT_MS) : 1
      if (flight && u < 1) {
        const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
        at[ax] = flight.from[ax] + (x - flight.from[ax]) * e
        at[ay] = flight.from[ay] + (y - flight.from[ay]) * e
        high = lift[p] = Math.sin(Math.PI * u)
        landed = false
      } else if (hand?.mine || Math.abs(x - at[ax]) + Math.abs(y - at[ay]) < 0.0015) {
        at[ax] = x
        at[ay] = y
      } else {
        at[ax] += (x - at[ax]) * slide
        at[ay] += (y - at[ay]) * slide
        busy = true
      }
      if (Math.abs(high - lift[p]) < 0.004) lift[p] = high
      else {
        lift[p] += (high - lift[p]) * rise
        busy = true
      }
      const big = group && !hand && this.edgesOnly && !this.borders.has(group) ? 0 : 1
      if (Math.abs(big - scale[p]) < 0.004) scale[p] = big
      else {
        scale[p] += (big - scale[p]) * rise
        busy = true
      }
      let flash = 0
      if (this.flashAt[p]) {
        const t = now - this.flashAt[p]
        busy = true
        if (t >= RIPPLE.ms) this.flashAt[p] = 0
        else if (t > 0) flash = Math.min(1, t / 70) * (1 - t / RIPPLE.ms) ** 2 * this.flashBy[p]
      }

      const i = p * STRIDE
      out[i + X] = at[ax]
      out[i + Y] = at[ay]
      out[i + DEPTH] = this.depth[p]
      out[i + SCALE] = scale[p]
      out[i + EDGES] = u < 1 ? this.flightEdges(p, now) : this.edges[p]
      out[i + LIFT] = lift[p]
      out[i + FLASH] = flash
      out[i + RING] = hand ? hand.ink : -1
      ;(lift[p] > AIRBORNE ? this.floating : this.resting).push(p)
    }
    if (flight) {
      if (landed) this.flight = null
      busy = true
    }
    return busy
  }

  /** 還沒飛出去的片跟隔壁也還沒飛的接著，看起來還是一整張 */
  private flightEdges(p: number, now: number): number {
    const { flight } = this
    const waiting = (q: number) => flight !== null && now - flight.since < flight.delay[q]
    if (!waiting(p)) return 0
    return this.board.beside(p).reduce((bits, q, side) => (q >= 0 && waiting(q) ? bits | (1 << side) : bits), 0)
  }

  /** 前後順序、哪幾邊接著別片：只有接起來或拿起來的時候會變 */
  private refresh() {
    this.stale = false
    const { board } = this
    // 大的在下面、小的在上面，單獨一片才不會被蓋住找不到；一樣大就後來動過的在上面
    const order = [...board.groups].sort((a, b) => b.pieces.length - a.pieces.length || a.z - b.z)
    this.layer = 1.9 / (order.length + 2)
    this.borders.clear()
    this.holders.clear()
    for (const person of this.people.values()) {
      const group = person.hold && person.id !== this.me ? board.of[person.hold.piece] : null
      if (group) this.holders.set(group, person)
    }
    this.depth.fill(0.97)
    order.forEach((group, i) => {
      const z = 0.97 - this.layer * (i + 1)
      for (const p of group.pieces) {
        this.depth[p] = z
        if (board.isBorder(p)) this.borders.add(group)
      }
    })
    this.order = order
    for (let p = 0; p < board.pieces; p++) {
      const group = board.of[p]
      this.edges[p] = board
        .beside(p)
        .reduce((bits, q, side) => (q >= 0 && board.of[q] === group ? bits | (1 << side) : bits), 0)
    }
  }

  /** 由上往下的每一組，找滑鼠底下是哪一片用 */
  *fromTop(): Generator<Group> {
    if (this.stale) this.refresh()
    for (let i = this.order.length - 1; i >= 0; i--) {
      const group = this.order[i]
      if (this.board.groups.has(group) && !this.isHidden(group)) yield group
    }
  }
}

const newPerson = (id: number, name: string, color: number, snaps: number): Person => ({
  id,
  name,
  color,
  snaps,
  x: 0,
  y: 0,
  here: false,
  moved: 0,
  hold: null,
  from: [0, 0],
  to: [0, 0],
  since: 0,
})
