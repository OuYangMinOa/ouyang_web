/**
 * 桌面上每一片在哪裡、誰跟誰接在一起。規則跟伺服器的 `backend/src/jigsaw_board.rs` 一模一樣：
 * 放手的瞬間先在這裡算一次，馬上「喀」一聲接好，不用等伺服器回來；伺服器說的才算數，不一樣就重拿整張桌面。
 */

import type { DropEvent, StateMessage } from './types'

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

export type Dropped = Pick<DropEvent, 'x' | 'y' | 'j' | 'n' | 'lock'>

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

  raise(group: Group) {
    group.z = ++this.top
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

  /** 整組都要留在桌面上 */
  clamp(group: Group, x: number, y: number): [number, number] {
    const [x0, y0, x1, y1] = this.table
    return [
      clamp(x, x0 + EDGE - group.c0 * UNIT, x1 - EDGE - (group.c1 + 1) * UNIT),
      clamp(y, y0 + EDGE - group.r0 * UNIT, y1 - EDGE - (group.r1 + 1) * UNIT),
    ]
  }

  /** 放在位移 (x, y)；`held` 是別人正拿著的組，不能接 */
  drop(group: Group, x: number, y: number, reach: number, held: (g: Group) => boolean): Dropped {
    reach = clamp(reach, MIN_REACH, MAX_REACH)
    let [tx, ty] = this.clamp(group, x, y)
    if (!near(tx, ty, 0, 0, reach)) {
      let anchor: Group | null = null
      for (const p of group.pieces) {
        for (const q of this.beside(p)) {
          const g = q < 0 ? null : this.of[q]
          if (!g || g === group || held(g) || !near(g.x, g.y, tx, ty, reach)) continue
          const size = g.pieces.length - (anchor?.pieces.length ?? 0)
          if (!anchor || size > 0 || (size === 0 && g.first < anchor.first)) anchor = g
        }
      }
      if (anchor) [tx, ty] = [anchor.x, anchor.y]
    }
    const lock = near(tx, ty, 0, 0, reach)
    if (lock) tx = ty = 0

    const j: number[] = []
    const queue = [...group.pieces]
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) {
      for (const q of this.beside(p)) {
        const g = q < 0 ? null : this.of[q]
        if (!g || g === group || held(g) || !near(g.x, g.y, tx, ty, reach)) continue
        j.push(g.first)
        queue.push(...g.pieces)
        this.absorb(group, g)
      }
    }
    j.sort((a, b) => a - b)
    const n = group.pieces.length
    this.put(group, tx, ty, lock)
    return { x: tx, y: ty, j, n, lock }
  }

  /** 照伺服器說的放好；false 是這裡跟伺服器對不起來了 */
  settle(event: DropEvent): boolean {
    const group = this.of[event.p]
    if (!group) return false
    for (const q of event.j) {
      const g = this.of[q]
      if (!g) return false
      if (g !== group) this.absorb(group, g)
    }
    const same = group.pieces.length === event.n
    this.put(group, event.x, event.y, event.lock)
    return same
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
    this.raise(group)
    if (lock) {
      for (const p of group.pieces) this.of[p] = null
      this.groups.delete(group)
    }
  }
}
