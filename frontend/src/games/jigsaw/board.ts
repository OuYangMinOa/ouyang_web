/**
 * 桌面上每一片在哪裡、誰跟誰接在一起。規則跟伺服器的 `backend/src/jigsaw_board.rs` 一模一樣：
 * 放手的瞬間先在這裡算一次，馬上「喀」一聲接好，不用等伺服器回來；伺服器說的才算數，不一樣就重拿整張桌面。
 *
 * 「手」（`hand`）是一次拿著的東西，每一組各一片，第一片是滑鼠抓著的。
 */

import type { DropEvent, Hit, StateMessage } from './types'

export const UNIT = 1000
export const MIN_REACH = 200
export const MAX_REACH = 420
const EDGE = 300

export type Group = {
  pieces: number[]
  /** 編號最小的那片 */
  first: number
  x: number
  y: number
  /** 佔了哪幾欄、哪幾列（含頭含尾） */
  c0: number
  r0: number
  c1: number
  r1: number
  /** 越大越晚動過，疊在上面 */
  z: number
}

export type Dropped = Pick<DropEvent, 'x' | 'y' | 'hits'>

const near = (ax: number, ay: number, bx: number, by: number, reach: number) =>
  Math.abs(ax - bx) <= reach && Math.abs(ay - by) <= reach

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(a, b), Math.max(Math.min(a, b), v))

export class Board {
  readonly cols: number
  readonly rows: number
  readonly table: StateMessage['table']
  /** 每一片在哪一組；null 是已經固定在底板上 */
  readonly of: (Group | null)[]
  readonly groups = new Set<Group>()
  private top = 0

  constructor(state: Pick<StateMessage, 'cols' | 'rows' | 'table' | 'groups'>) {
    this.cols = state.cols
    this.rows = state.rows
    this.table = state.table
    this.of = Array.from({ length: state.cols * state.rows }, () => null)
    for (const [x, y, ...pieces] of state.groups) {
      const group: Group = { pieces, first: Math.min(...pieces), x, y, c0: Infinity, r0: Infinity, c1: 0, r1: 0, z: ++this.top }
      for (const p of pieces) {
        const [c, r] = this.cell(p)
        group.c0 = Math.min(group.c0, c)
        group.r0 = Math.min(group.r0, r)
        group.c1 = Math.max(group.c1, c)
        group.r1 = Math.max(group.r1, r)
        this.of[p] = group
      }
      this.groups.add(group)
    }
  }

  get pieces() {
    return this.of.length
  }

  /** 接上了幾片：散著的每一組還差一次才會接到底板上 */
  get joined() {
    return this.of.length - this.groups.size
  }

  cell(piece: number): [c: number, r: number] {
    return [piece % this.cols, Math.floor(piece / this.cols)]
  }

  /** 手上的每一組，順序一樣 */
  inHand(hand: number[]): Group[] {
    return hand.flatMap((p) => this.of[p] ?? [])
  }

  /** 手上的都疊到最上面，彼此的前後不變 */
  raise(groups: Group[]) {
    for (const group of [...groups].sort((a, b) => a.z - b.z)) group.z = ++this.top
  }

  /** 上、右、下、左的片，邊緣外是 -1 */
  beside(piece: number): [number, number, number, number] {
    const [c, r] = this.cell(piece)
    return [
      r > 0 ? piece - this.cols : -1,
      c + 1 < this.cols ? piece + 1 : -1,
      r + 1 < this.rows ? piece + this.cols : -1,
      c > 0 ? piece - 1 : -1,
    ]
  }

  /** 這片在整張圖的邊上 */
  isBorder(piece: number) {
    return this.beside(piece).includes(-1)
  }

  /** 這幾組一起移動 (dx, dy)，最多能走多遠：全部都要留在桌面上，最靠近桌邊的那組說了算 */
  slide(groups: Group[], dx: number, dy: number): [number, number] {
    const [x0, y0, x1, y1] = this.table
    let [left, top, right, bottom] = [-Infinity, -Infinity, Infinity, Infinity]
    for (const g of groups) {
      left = Math.max(left, x0 + EDGE - g.c0 * UNIT - g.x)
      top = Math.max(top, y0 + EDGE - g.r0 * UNIT - g.y)
      right = Math.min(right, x1 - EDGE - (g.c1 + 1) * UNIT - g.x)
      bottom = Math.min(bottom, y1 - EDGE - (g.r1 + 1) * UNIT - g.y)
    }
    return [clamp(dx, left, right), clamp(dy, top, bottom)]
  }

  /** 第一組放到 (x, y)（超出桌面就停在桌邊），其他的移動一樣多 */
  carry(groups: Group[], x: number, y: number) {
    const [dx, dy] = this.slide(groups, x - groups[0].x, y - groups[0].y)
    for (const g of groups) {
      g.x += dx
      g.y += dy
    }
    this.raise(groups)
  }

  /** 放下手上的東西，第一組放在 (x, y)，再照順序一組一組看有沒有吸過去；`held` 是別人正拿著的組，不能接 */
  drop(hand: number[], x: number, y: number, reach: number, held: (g: Group) => boolean): Dropped {
    const pairs = hand.flatMap((p): [number, Group][] => (this.of[p] ? [[p, this.of[p]]] : []))
    const groups = pairs.map(([, group]) => group)
    if (!groups.length) return { x, y, hits: [] }
    this.carry(groups, x, y)
    ;({ x, y } = groups[0])
    reach = clamp(reach, MIN_REACH, MAX_REACH)
    // 已經不在 `this.groups` 裡的，是被同一手的別組接走了
    const hits = pairs.flatMap(([p, group]) => (this.groups.has(group) ? (this.snap(p, group, reach, held) ?? []) : []))
    return { x, y, hits }
  }

  /**
   * 放在現在的位置：離底板上正確的位置夠近就固定住，不然對齊旁邊最大的一組；
   * 對齊之後旁邊位移差不多的組也一起接上。都沒有就是 null
   */
  private snap(piece: number, group: Group, reach: number, held: (g: Group) => boolean): Hit | null {
    let { x, y } = group
    if (!near(x, y, 0, 0, reach)) {
      let anchor: Group | null = null
      for (const p of group.pieces) {
        for (const q of this.beside(p)) {
          const g = q < 0 ? null : this.of[q]
          if (!g || g === group || held(g) || !near(g.x, g.y, x, y, reach)) continue
          const size = g.pieces.length - (anchor?.pieces.length ?? 0)
          if (!anchor || size > 0 || (size === 0 && g.first < anchor.first)) anchor = g
        }
      }
      if (anchor) ({ x, y } = anchor)
    }
    const lock = near(x, y, 0, 0, reach)
    if (lock) x = y = 0

    const j: number[] = []
    const queue = [...group.pieces]
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) {
      for (const q of this.beside(p)) {
        const g = q < 0 ? null : this.of[q]
        if (!g || g === group || held(g) || !near(g.x, g.y, x, y, reach)) continue
        j.push(g.first)
        queue.push(...g.pieces)
        this.absorb(group, g)
      }
    }
    if (!j.length && !lock) return null
    this.put(group, x, y, lock)
    return { p: piece, x, y, j: j.sort((a, b) => a - b), n: group.pieces.length, lock }
  }

  /** 照伺服器說的放好；false 是這裡跟伺服器對不起來了 */
  settle(hand: number[], event: DropEvent): boolean {
    const groups = this.inHand(hand)
    if (!groups.length || groups.length !== event.k) return false
    this.carry(groups, event.x, event.y)
    if (groups[0].x !== event.x || groups[0].y !== event.y) return false
    for (const { p, x, y, j, n, lock } of event.hits) {
      const group = this.of[p]
      if (!group) return false
      for (const q of j) {
        const g = this.of[q]
        if (!g) return false
        if (g !== group) this.absorb(group, g)
      }
      if (group.pieces.length !== n) return false
      this.put(group, x, y, lock)
    }
    return true
  }

  private absorb(group: Group, other: Group) {
    for (const p of other.pieces) {
      this.of[p] = group
      group.pieces.push(p)
    }
    this.groups.delete(other)
    group.first = Math.min(group.first, other.first)
    group.c0 = Math.min(group.c0, other.c0)
    group.r0 = Math.min(group.r0, other.r0)
    group.c1 = Math.max(group.c1, other.c1)
    group.r1 = Math.max(group.r1, other.r1)
  }

  private put(group: Group, x: number, y: number, lock: boolean) {
    group.x = x
    group.y = y
    if (lock) {
      for (const p of group.pieces) this.of[p] = null
      this.groups.delete(group)
    }
  }
}
