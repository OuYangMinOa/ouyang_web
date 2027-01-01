/**
 * 桌面上的一切：拼片接成什麼樣子（`board.ts`）、誰在桌邊、誰拿著哪幾組、自己選了哪些，以及每一片現在該畫在哪裡。
 *
 * 伺服器的訊息和自己的拿起、放下都改這裡；每一格呼叫 `tick`，每一片往它該在的地方滑過去，再把結果寫給畫面引擎。
 * 自己放下的時候先照同一套規則算出結果（`Board.drop`），馬上接起來；伺服器回來的跟算的一樣就什麼都不用做，
 * 不一樣（例如那一組剛好被別人拿走）就請伺服器把整張桌面再送一次。
 */

import { Board, UNIT, type Dropped, type Group } from './board'
import type { Rect } from './camera'
import { CHOSEN, DEPTH, EDGES, FLASH, LIFT, RING, SCALE, STRIDE, X, Y } from './painter'
import type { ClientMessage, Done, DropEvent, Hit, Info, StateMessage, TableEvent } from './types'

/** 手上的東西：每一組各記一片，第一片是滑鼠抓著的；`gx`、`gy` 是滑鼠減掉第一組的位移 */
type Hold = { hand: number[]; gx: number; gy: number }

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

/** 一個人手上的那幾組。`at` 是滑鼠現在的位置（自己的或 `person` 的），`dx`、`dy` 是現在比放著的時候移動了多少 */
type Carry = { groups: Group[]; hold: Hold; at: { x: number; y: number }; person: Person | null; dx: number; dy: number; ink: number }

export type TableSound = 'pick' | 'put' | 'snap' | 'lock' | 'join'

export type TableEvents = {
  /** 名單、進度這些要重新顯示 */
  change: () => void
  send: (message: ClientMessage) => void
  /** `joined` 是接完之後整張接上幾片，`gained` 是這一下多了幾片（拿起來的時候是拿了幾組） */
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
/** 滑鼠底下的、選起來的浮多高 */
const HOVERED = 0.2
const PICKED = 0.13
/** 打散時一片飛多久 */
const FLIGHT_MS = 950

export class Table {
  readonly info: Info
  readonly people = new Map<number, Person>()
  board: Board
  me = 0
  owner = false
  done: Done | null = null
  /** 自己手上的，和滑鼠現在的位置；`sure` 是伺服器確認過了 */
  hold: (Hold & { x: number; y: number; sure: boolean }) | null = null
  /** 選起來的一共幾片 */
  selected = 0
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
  /** 選起來的組，和現在這個框框到的（放開才真的算） */
  private readonly picked = new Set<Group>()
  private readonly boxed = new Set<Group>()
  /** 自己放下、伺服器還沒回的；`hand` 跟 `Hold` 的一樣 */
  private sent: (Dropped & { hand: number[] })[] = []
  /** 自己拿起來幾次，伺服器還沒回 */
  private waiting = 0
  private asked = false
  /** 接起來的樣子或前後順序變了，要重算 */
  private stale = true
  /** 每一組由下往上的順序、有邊緣片的組 */
  private order: Group[] = []
  private readonly borders = new Set<Group>()
  /** 每個人手上的東西，和每一組在誰手上 */
  private carries: Carry[] = []
  private readonly carried = new Map<Group, Carry>()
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
    this.waiting = 0
    this.stale = true
  }

  /** 整張桌面重新送來：片從現在的地方滑過去 */
  load(state: StateMessage, now: number) {
    const scattered = state.joined === 0 && this.board.joined > 0
    const picked = [...this.picked].map((group) => group.first)
    this.board = new Board(state)
    this.asked = false
    this.sent = []
    this.hover = null
    this.adopt(state)
    // 選起來的還是同一批
    this.picked.clear()
    this.boxed.clear()
    for (const group of this.board.inHand(picked)) this.picked.add(group)
    this.prune()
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
    let mine: number[] = []
    for (const [id, gx, gy, ...hand] of state.held) {
      const person = this.people.get(id)
      if (person) person.hold = { hand, gx, gy }
      if (id === this.me) mine = hand
    }
    // 還沒確認的是剛拿起來，訊息還在路上；確認過卻不一樣，是伺服器已經替我們放下了（太久沒動）
    if (this.hold?.sure) {
      if (mine[0] === this.hold.hand[0]) this.hold.hand = mine
      else this.hold = null
    }
    this.done = state.done
    this.stale = true
  }

  receive(events: TableEvent[], now: number) {
    for (const e of events) this.apply(e, now)
    this.prune()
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
        const person = this.people.get(e.id)
        if (person) person.hold = { hand: e.p, gx: e.x, gy: e.y }
        // 回的是現在手上這一手（不是更早、已經放下的）：有幾組剛好被別人先拿走的話，手上就少那幾組
        if (e.id === this.me && this.answered() && this.hold) {
          this.hold.hand = e.p
          this.hold.sure = true
        }
        this.board.raise(this.board.inHand(e.p))
        this.stale = true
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
        this.unpick()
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

  /** 伺服器回了一次拿起來的結果；true 是已經回到最新的那一次 */
  private answered(): boolean {
    this.waiting = Math.max(0, this.waiting - 1)
    return this.waiting === 0
  }

  private dropped(e: DropEvent, now: number) {
    const mine = e.id === this.me
    const person = this.people.get(e.id)
    const hand = person?.hold?.hand ?? []
    if (person) {
      person.hold = null
      person.snaps = e.s
    }
    if (mine) {
      const guess = this.sent.shift()
      if (guess) {
        const same = guess.hand[0] === e.p && guess.hand.length === e.k && guess.x === e.x && guess.y === e.y && sameHits(guess.hits, e.hits)
        if (!same) this.sync()
        return
      }
      // 沒有放下卻收到放下：太久沒動，伺服器替我們放的
      if (this.hold?.sure) this.hold = null
    }
    const before = this.board.joined
    const late = this.overtaken([...hand, ...e.hits.flatMap((h) => h.j)])
    if (!this.board.settle(hand, e) || late) this.sync()
    this.stale = true
    this.land(e.hits, mine, before, now)
  }

  /**
   * 別人這一手（`pieces` 是他放下的和接到的）動到了我已經放下、但伺服器還沒處理到的組。
   * 伺服器先做了他的，我那一手的起點就跟我算的時候不一樣，回來的結果卻可能看起來一樣，所以在這裡就要認出來。
   * 我的到的時候他還拿著就不用認：我會少拿到幾組，或接不到他手上的，回來的結果一定不一樣
   */
  private overtaken(pieces: number[]): boolean {
    if (!this.sent.length || !pieces.length) return false
    const { of } = this.board
    const away = new Set(this.sent.flatMap(({ hand }) => hand.map((p) => of[p])))
    return pieces.some((p) => away.has(of[p]))
  }

  /** 放下時的聲音和閃光；`before` 是放下之前接上幾片 */
  private land(hits: Hit[], mine: boolean, before: number, now: number) {
    const { joined } = this.board
    this.on.sound(hits.some((h) => h.lock) ? 'lock' : hits.length ? 'snap' : 'put', mine, joined, joined - before)
    for (const { p } of hits) this.ripple(p, now)
  }

  /** 從這一片往外閃一圈一圈的光，只到它現在那一組 */
  private ripple(piece: number, now: number) {
    const group = this.board.of[piece]
    const [c, r] = this.board.cell(piece)
    const { cols, rows } = this.board
    const far = RIPPLE.reach
    for (let y = Math.max(0, r - far); y <= Math.min(rows - 1, r + far); y++) {
      for (let x = Math.max(0, c - far); x <= Math.min(cols - 1, c + far); x++) {
        const q = y * cols + x
        const away = Math.hypot(x - c, y - r)
        if (this.board.of[q] !== group || away > far) continue
        const bright = 1 - away / (far + 1)
        // 同一手接上好幾個地方：近的那個說了算
        if (this.flashAt[q] >= now && this.flashBy[q] >= bright) continue
        this.flashAt[q] = now + away * RIPPLE.step
        this.flashBy[q] = bright
      }
    }
  }

  /** 我以為拿到了，其實在別人手上 */
  deny(piece: number) {
    if (this.answered() && this.hold?.hand[0] === piece) this.hold = null
    const at = this.sent.findIndex((s) => s.hand[0] === piece)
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
    return this.carried.get(group)?.person ?? null
  }

  /** 還有邊緣的片沒放上底板 */
  get edgesLeft(): boolean {
    if (this.stale) this.refresh()
    return this.borders.size > 0
  }

  /** 藏起來的（只看邊緣時，沒有邊緣片的組）；別人拿著的還是看得到 */
  private isHidden(group: Group) {
    return this.edgesOnly && !this.borders.has(group) && !this.carried.has(group)
  }

  /** 只看邊緣的片；藏起來的就不算選起來了 */
  showEdges(on: boolean) {
    this.edgesOnly = on && this.edgesLeft
    this.prune()
  }

  /** 拿起來，選起來的其中一片就是全部一起拿；在別人手上就回傳那個人 */
  grab(piece: number, x: number, y: number): Person | null {
    const group = this.board.of[piece]
    if (!group || this.hold) return null
    const holder = this.holderOf(group)
    if (holder) return holder
    const rest = this.picked.has(group) ? [...this.picked].filter((g) => g !== group) : []
    const hand = [piece, ...rest.map((g) => g.first)]
    ;[x, y] = [Math.round(x), Math.round(y)]
    this.hold = { hand, gx: x - group.x, gy: y - group.y, x, y, sure: false }
    this.waiting++
    this.board.raise([group, ...rest])
    this.stale = true
    this.on.send({ type: 'grab', p: hand, x, y })
    this.on.sound('pick', true, 0, hand.length)
    this.on.change()
    return null
  }

  move(x: number, y: number) {
    if (this.hold) [this.hold.x, this.hold.y] = [Math.round(x), Math.round(y)]
  }

  /** 放下；`reach` 是多近就吸過去 */
  drop(reach: number, now: number) {
    const { hold } = this
    this.hold = null
    if (!hold || !this.board.of[hold.hand[0]]) return
    const [x, y, r] = [hold.x - hold.gx, hold.y - hold.gy, Math.round(reach)]
    this.on.send({ type: 'drop', x, y, r })
    const before = this.board.joined
    const dropped = this.board.drop(hold.hand, x, y, r, (g) => this.holderOf(g) !== null)
    this.sent.push({ ...dropped, hand: hold.hand })
    this.stale = true
    this.land(dropped.hits, true, before, now)
    this.prune()
    // 都接成一組了，不用再選著
    if (this.picked.size < 2) this.unpick()
    this.on.change()
  }

  /** 拿錯了：放回原來的地方 */
  putBack(now: number) {
    const group = this.hold && this.board.of[this.hold.hand[0]]
    if (!group || !this.hold) return
    this.move(group.x + this.hold.gx, group.y + this.hold.gy)
    this.drop(0, now)
  }

  // ---- 選起來一起搬 ----

  /** 這一片選起來了（框到的也算） */
  isPicked(piece: number): boolean {
    const group = this.board.of[piece]
    return group !== null && (this.picked.has(group) || this.boxed.has(group))
  }

  /** 選起來，已經選了就拿掉；在別人手上就回傳那個人 */
  toggle(piece: number): Person | null {
    const group = this.board.of[piece]
    if (!group) return null
    const holder = this.holderOf(group)
    if (holder) return holder
    if (!this.picked.delete(group)) this.picked.add(group)
    this.recount()
    return null
  }

  /** 正在拉一個框（單位是片）：一組有一半以上的片中心在裡面就算框到 */
  box([x0, y0, x1, y1]: Rect) {
    this.boxed.clear()
    const { at, board } = this
    for (const group of this.fromTop()) {
      if (this.holderOf(group)) continue
      let inside = 0
      for (const p of group.pieces) {
        const [c, r] = board.cell(p)
        const [x, y] = [c + 0.5 + at[p * 2], r + 0.5 + at[p * 2 + 1]]
        if (x > x0 && x < x1 && y > y0 && y < y1) inside++
      }
      if (inside * 2 >= group.pieces.length) this.boxed.add(group)
    }
    this.recount()
  }

  /** 框拉好了；`keep` 是 false 就當作沒拉過 */
  endBox(keep: boolean) {
    if (keep) for (const group of this.boxed) this.picked.add(group)
    this.boxed.clear()
    this.recount()
  }

  /** 都不選了；本來就沒選是 false */
  unpick(): boolean {
    const any = this.selected > 0
    this.picked.clear()
    this.boxed.clear()
    this.recount()
    return any
  }

  /** 選起來之後接到別組去的、被別人拿走的、藏起來的，都不算了 */
  private prune() {
    if (!this.picked.size && !this.boxed.size) return
    for (const set of [this.picked, this.boxed]) {
      for (const g of set) if (!this.board.groups.has(g) || this.holderOf(g) || this.isHidden(g)) set.delete(g)
    }
    this.recount()
  }

  private recount() {
    let n = 0
    for (const g of this.picked) n += g.pieces.length
    for (const g of this.boxed) if (!this.picked.has(g)) n += g.pieces.length
    if (n === this.selected) return
    this.selected = n
    this.on.change()
  }

  /** 這一片現在畫在哪裡（位移，單位是片） */
  shown(piece: number): [number, number] {
    return [this.at[piece * 2], this.at[piece * 2 + 1]]
  }

  /** 斷線了：手上的留在現在的位置，等重新連上再對齊 */
  letGo() {
    const { hold } = this
    const groups = hold ? this.board.inHand(hold.hand) : []
    if (hold && groups.length) this.board.carry(groups, hold.x - hold.gx, hold.y - hold.gy)
    this.hold = null
    this.sent = []
    this.waiting = 0
    this.asked = false
    this.stale = true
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

  /** 往前走 `dt` 毫秒，把每一片寫進 `out`；回傳還有沒有東西在動 */
  tick(now: number, dt: number, out: Float32Array): boolean {
    if (this.stale) this.refresh()
    const { board, at, lift, scale } = this
    let busy = false

    for (const person of this.people.values()) {
      if (!person.here) continue
      const t = Math.min(1, (now - person.since) / (this.gap * 1.2))
      person.x = person.from[0] + (person.to[0] - person.from[0]) * t
      person.y = person.from[1] + (person.to[1] - person.from[1]) * t
      if (t < 1) busy = true
    }
    for (const carry of this.carries) {
      const { groups, hold, person } = carry
      ;[carry.dx, carry.dy] = board.slide(groups, carry.at.x - hold.gx - groups[0].x, carry.at.y - hold.gy - groups[0].y)
      carry.ink = person ? (this.inks[person.color] ?? 0) : -1
    }

    const slide = 1 - Math.exp(-dt / 42)
    const rise = 1 - Math.exp(-dt / 55)
    const { flight } = this
    let landed = true
    this.resting.length = this.floating.length = 0
    for (let p = 0; p < board.pieces; p++) {
      const group = board.of[p]
      const hand = group && this.carried.get(group)
      const picked = group !== null && (this.picked.has(group) || this.boxed.has(group))
      const [ax, ay] = [p * 2, p * 2 + 1]
      const x = ((group?.x ?? 0) + (hand ? hand.dx : 0)) / UNIT
      const y = ((group?.y ?? 0) + (hand ? hand.dy : 0)) / UNIT
      let high = hand ? 1 : group && group === this.hover ? HOVERED : picked ? PICKED : 0
      const u = flight ? Math.max(0, (now - flight.since - flight.delay[p]) / FLIGHT_MS) : 1
      if (flight && u < 1) {
        const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
        at[ax] = flight.from[ax] + (x - flight.from[ax]) * e
        at[ay] = flight.from[ay] + (y - flight.from[ay]) * e
        high = lift[p] = Math.sin(Math.PI * u)
        landed = false
      } else if ((hand && !hand.person) || Math.abs(x - at[ax]) + Math.abs(y - at[ay]) < 0.0015) {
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
      out[i + RING] = picked ? CHOSEN : hand ? hand.ink : -1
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
    this.carries = []
    this.carried.clear()
    const carry = (hold: Hold | null, at: { x: number; y: number }, person: Person | null) => {
      const groups = hold ? board.inHand(hold.hand) : []
      if (!hold || !groups.length) return
      const hand = { groups, hold, at, person, dx: 0, dy: 0, ink: -1 }
      this.carries.push(hand)
      for (const group of groups) this.carried.set(group, hand)
    }
    for (const person of this.people.values()) if (person.id !== this.me) carry(person.hold, person, person)
    if (this.hold) carry(this.hold, this.hold, null)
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

const sameHits = (a: Hit[], b: Hit[]) =>
  a.length === b.length &&
  a.every((h, i) => h.p === b[i].p && h.x === b[i].x && h.y === b[i].y && h.n === b[i].n && h.lock === b[i].lock && h.j.join() === b[i].j.join())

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
